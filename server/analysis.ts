import { z } from "zod";
import type { Book, Forecast } from "../shared/model";
import { interval } from "./engine";

export async function forecast(b: Book): Promise<Forecast | undefined> {
  const token = b.tokens.find(
    (t) => !t.flags.length && (b.history[t.mint]?.length ?? 0) >= 15,
  );
  if (!token) return;
  const prices = b.history[token.mint].map((p) => p.value);
  const url = process.env.CHRONOS_SERVICE_URL || "http://127.0.0.1:8000";
  const response = await fetch(url + "/forecast", {
    method: "POST",
    headers: { "content-type": "application/json" },
    signal: AbortSignal.timeout(25000),
    body: JSON.stringify({
      prices,
      token: token.mint,
      prediction_length: 3,
      candle_seconds: interval(b.mode) / 1000,
    }),
  });
  if (!response.ok) throw Error("Forecast unavailable");
  const { forecasts } = z
    .object({
      forecasts: z
        .array(
          z.object({ low: z.number(), median: z.number(), high: z.number() }),
        )
        .length(3),
    })
    .parse(await response.json());
  return {
    ...forecasts[2],
    mint: token.mint,
    symbol: token.symbol,
    time: b.updated,
    start: token.price,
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
