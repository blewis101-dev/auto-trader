import { z } from "zod";
import {
  horizons,
  type Book,
  type Forecast,
  type Point,
  type Token,
} from "../shared/model";
import { interval } from "./engine";
import { source } from "./strategy";
import { backfill } from "./candles";
import { rsi8, reportSignal } from "../shared/indicators";
import { performanceOf } from "../shared/research";
export const batchSize = Math.max(
  1,
  Math.min(12, parseInt(process.env.CHRONOS_BATCH_SIZE ?? "4") || 4),
);
const step = z.object({
  low: z.number(),
  median: z.number(),
  high: z.number(),
});
const batch = z.object({
  results: z.record(z.string(), z.array(step).length(60)),
  features: z.array(z.string()),
  cpuMs: z.number(),
  inferenceMs: z.number(),
});
function features(series: Point[], prices: number[]) {
  if (
    process.env.CHRONOS_FEATURES !== "true" ||
    series.length !== prices.length
  )
    return {};
  const field = (k: keyof Point) =>
    series.every((v) => v[k] != null) ? series.map((v) => v[k]) : undefined;
  const rsi = rsi8(prices);
  return {
    liquidity_history: field("liquidity"),
    volume_history: field("volume"),
    buy_pressure: field("pressure"),
    buyer_history: field("buyers"),
    holder_history: field("holders"),
    sol_history: field("solUsd"),
    rsi_history: [...Array(8).fill(50), ...rsi],
    volatility_history: prices.map((p, i) =>
      i ? Math.abs(p / prices[i - 1] - 1) : 0,
    ),
    acceleration_history: field("volume")
      ? series.map((p, i) =>
          i && series[i - 1].volume ? p.volume! / series[i - 1].volume! : 1,
        )
      : undefined,
  };
}
export function candidates(b: Book) {
  const last = new Map<string, number>();
  for (const f of b.forecasts) if (!last.has(f.mint)) last.set(f.mint, f.time);
  const score = (t: Token) =>
    Math.min(
      200,
      (b.updated - (last.get(t.mint) ?? b.history[t.mint][0].time)) /
        interval(b.mode),
    ) +
    (b.positions.some((p) => p.mint === t.mint) ? 6 : 0) +
    (b.watched?.includes(t.mint) ? 3 : 0) +
    (t.stage === "Breakout" ? 4 : 0) +
    t.organic / 100;
  return b.tokens
    .filter(
      (t) =>
        t.seen &&
        (b.history[t.mint]?.length ?? 0) >= 15 &&
        (!t.flags.length ||
          b.watched?.includes(t.mint) ||
          b.positions.some((p) => p.mint === t.mint)),
    )
    .sort((x, y) => score(y) - score(x));
}
export async function forecastBatch(b: Book, tokens: Token[], manual: boolean) {
  const items = await Promise.all(
    tokens.map(async (t) => {
      const series = b.history[t.mint] ?? [];
      const last = series.at(-1);
      if (!last || Date.now() - last.time > interval(b.mode) * 1.5)
        throw Error("Waiting for fresh prices.");
      let prices = series.map((p) => p.value);
      if (manual && b.mode === "market" && prices.length < 15)
        prices = await backfill(t, series).catch(() => {
          throw Error(
            "No continuous pool history. Pin this token until 15 live samples arrive.",
          );
        });
      if (prices.length < 15)
        throw Error("Need 15 consecutive samples. Available: " + prices.length);
      return {
        token: t.mint,
        prices,
        prediction_length: 60,
        candle_seconds: interval(b.mode) / 1000,
        ...features(series, prices),
      };
    }),
  );
  const res = await fetch(
    (process.env.CHRONOS_SERVICE_URL || "http://127.0.0.1:8000") + "/batch",
    {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ items }),
      signal: AbortSignal.timeout(55000),
    },
  ).catch(() => {
    throw Error("Chronos unreachable. Start python/server.py.");
  });
  if (!res.ok) throw Error("Chronos batch HTTP " + res.status);
  const result = batch.parse(await res.json());
  const forecasts: Forecast[] = items.map(({ token, prices }, i) => {
    const t = tokens[i],
      steps = result.results[token],
      time = b.history[token].at(-1)!.time,
      start = prices.at(-1)!,
      rsi = rsi8(prices).at(-1)!;
    if (!steps || steps.some((s) => s.low > s.median || s.median > s.high))
      throw Error("Invalid prediction interval");
    return {
      ...steps[2],
      steps: steps.slice(0, 3),
      outlook: horizons.map((horizon) => ({ horizon, ...steps[horizon - 1] })),
      inputs: prices,
      rsi,
      signal: reportSignal(rsi, steps[2].median, start),
      mint: t.mint,
      symbol: t.symbol,
      time,
      start,
      count: prices.length,
      manual,
      generated: Date.now(),
      features: result.features,
      sourceGroup: source(t),
      ageHours: t.created
        ? (time - Date.parse(t.created)) / 3600000
        : undefined,
      depth: t.liquidity,
      source: prices.length > b.history[token].length ? "pool" : "samples",
    };
  });
  return { forecasts, cpuMs: result.cpuMs, inferenceMs: result.inferenceMs };
}
export async function review(book: Book, mint: string, kind?: string) {
  const t = book.tokens.find((t) => t.mint === mint);
  if (!process.env.OPENAI_API_KEY || (!t && !kind))
    throw Error("Review unavailable");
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
  const input = kind
    ? {
        task:
          kind +
          " research review. Explain trade outcomes, execution bias, missing evidence, and one falsifiable comparison. Do not invent causes.",
        mode: book.mode,
        rules: book.rules,
        recent: book.fills.slice(0, 12),
        decisions: book.log?.slice(0, 12),
        strategies: book.arena?.bots.map((b) => ({
          strategy: b.strategy,
          ...performanceOf(b),
        })),
        forecasts: book.forecasts
          .filter((f) => f.actual)
          .slice(0, 15)
          .map((f) => [f.start, f.median, f.actual]),
      }
    : {
        mode: book.mode,
        mint,
        price: t!.price,
        liquidityUSD: t!.liquidity,
        organic: t!.organic,
        changePct: t!.change,
        flags: t!.flags,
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
