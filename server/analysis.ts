import { z } from "zod";
import type { Book, Forecast } from "../shared/model";
import { interval } from "./engine";
import { backfill } from "./candles";
import { rsi8, reportSignal } from "../shared/indicators";

export async function forecast(
  b: Book,
  mint?: string,
): Promise<Forecast | undefined> {
  const token = b.tokens.find((t) =>
    mint
      ? t.mint === mint
      : !t.flags.length &&
        (b.mode === "sandbox" || t.discovery?.length) &&
        (b.history[t.mint]?.length ?? 0) >= 15,
  );
  if (!token) {
    if (mint) throw Error("Select a current token.");
    return;
  }
  const samples = b.history[token.mint] ?? [];
  const last = samples.at(-1);
  if (!last || Date.now() - last.time > interval(b.mode) * 1.5)
    throw Error("Waiting for a fresh market price.");
  let prices = samples.map((p) => p.value);
  if (mint && b.mode === "market" && prices.length < 15) {
    prices = await backfill(token, samples).catch((e) => {
      const reason =
        e instanceof Error && e.constructor === Error
          ? e.message
          : "Candle history unavailable.";
      throw Error(
        reason +
          " Pin this token and retry at 15 live samples (" +
          samples.length +
          "/15).",
      );
    });
  }
  if (prices.length < 15)
    throw Error(
      "Chronos needs 15 consecutive samples. Available: " + prices.length + ".",
    );
  const url = process.env.CHRONOS_SERVICE_URL || "http://127.0.0.1:8000";
  const response = await fetch(url + "/forecast", {
    method: "POST",
    headers: { "content-type": "application/json" },
    signal: AbortSignal.timeout(45000),
    body: JSON.stringify({
      prices,
      token: token.mint,
      prediction_length: 3,
      candle_seconds: interval(b.mode) / 1000,
    }),
  }).catch(() => {
    throw Error(
      "Chronos unavailable. Start python/server.py or check CHRONOS_SERVICE_URL.",
    );
  });
  if (!response.ok) throw Error("Chronos returned HTTP " + response.status);
  const { forecasts } = z
    .object({
      forecasts: z
        .array(
          z.object({ low: z.number(), median: z.number(), high: z.number() }),
        )
        .length(3),
    })
    .parse(await response.json());
  const rsi = rsi8(prices).at(-1)!;
  return {
    inputs: prices,
    rsi,
    signal: reportSignal(rsi, forecasts[2].median, last.value),
    ...forecasts[2],
    mint: token.mint,
    symbol: token.symbol,
    time: last.time,
    start: last.value,
    source: prices.length > samples.length ? "pool" : "samples",
    count: prices.length,
    steps: forecasts,
  };
}

export async function review(book: Book, mint: string) {
  const t = book.tokens.find((t) => t.mint === mint);
  if (!process.env.OPENAI_API_KEY || !t) throw Error("Review unavailable");
  const [{ createDeepAgent }, { ChatOpenAI }] = await Promise.all([
    import("deepagents"),
    import("@langchain/openai"),
  ]);
  const model = new ChatOpenAI({
    model: process.env.AGENT_MODEL || "gpt-4.1-mini",
    maxRetries: 0,
    timeout: 20000,
  });
  const agent = createDeepAgent({
    model,
    systemPrompt:
      "Review a paper trading snapshot in at most 90 words. Explain eligibility, costs, market evidence and uncertainty. Prices are SOL. Never infer missing data. No tools or actions are required.",
  });
  const f = book.forecasts.find((f) => f.mint === mint);
  const input = {
    mode: book.mode,
    mint,
    price: t.price,
    liquidityUSD: t.liquidity,
    organic: t.organic,
    changePct: t.change,
    flags: t.flags,
    rules: book.rules,
    forecast: f && {
      time: f.time,
      median: f.median,
      start: f.start,
      actual: f.actual,
    },
    prices: book.history[mint]?.slice(-12),
  };
  const result = await agent.invoke(
    { messages: [{ role: "user", content: JSON.stringify(input) }] },
    { recursionLimit: 6, signal: AbortSignal.timeout(35000) },
  );
  const text = result.messages.at(-1)?.content;
  if (typeof text !== "string" || !text.trim())
    throw Error("No review returned");
  return { mint, time: Date.now(), text: text.slice(0, 2000) };
}
