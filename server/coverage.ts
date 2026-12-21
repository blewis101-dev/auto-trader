import type { Book, Token } from "../shared/model";
import { interval } from "./engine";
import { ranked } from "./strategy";
import { backfill } from "./candles";

// Pool candles are model inputs only. Never inject them into marks, RSI
// history for other strategies, replay frames, or resolved outcomes.
const seeds = new Map<
  string,
  { head: number; prefix: number[]; retry: number }
>();
export const minSamples = 15;
function seed(b: Book, mint: string) {
  if (b.mode !== "market") return;
  const entry = seeds.get(mint);
  if (entry && entry.head === b.history[mint]?.[0]?.time) return entry;
}
export function pricesFor(b: Book, mint: string) {
  const prices = (b.history[mint] ?? []).map((p) => p.value);
  if (prices.length >= minSamples) return prices;
  return [...(seed(b, mint)?.prefix ?? []), ...prices].slice(-120);
}
export async function prepareHistory(b: Book, t: Token) {
  const local = b.history[t.mint];
  if (
    b.mode !== "market" ||
    !local?.length ||
    pricesFor(b, t.mint).length >= minSamples
  )
    return;
  const prefix = await backfill(t, local)
    .then((prices) => prices.slice(0, -local.length))
    .catch(() => []);
  seeds.set(t.mint, {
    head: local[0].time,
    prefix,
    retry: Date.now() + 300000,
  });
}
export function forecastPlan(b: Book) {
  const last = new Map<string, number>();
  for (const f of b.forecasts) if (!last.has(f.mint)) last.set(f.mint, f.time);
  const held = new Set(
    [
      ...b.positions,
      ...(b.arena?.enabled ? b.arena.bots.flatMap((bot) => bot.positions) : []),
    ].map((p) => p.mint),
  );
  const pinned = new Set(b.watched);
  const score = (t: Token) =>
    Math.min(
      200,
      (b.updated - (last.get(t.mint) ?? b.history[t.mint][0].time)) /
        interval(b.mode),
    ) +
    (held.has(t.mint) ? 8 : 0) +
    (pinned.has(t.mint) ? 3 : 0) +
    (ranked(t) ? 3 : 0) +
    (t.stage === "Breakout" ? 4 : 0) +
    t.organic / 100;
  const pool = b.tokens
    .filter(
      (t) =>
        t.seen &&
        b.history[t.mint]?.at(-1)?.time === b.updated &&
        (!t.flags.length || pinned.has(t.mint) || held.has(t.mint)),
    )
    .sort((a, c) => score(c) - score(a));
  const ready: Token[] = [],
    warming: Token[] = [],
    covered: Token[] = [];
  for (const t of pool) {
    if (last.get(t.mint) === b.updated) covered.push(t);
    else if (
      b.history[t.mint].length + (seed(b, t.mint)?.prefix.length ?? 0) >=
      minSamples
    )
      ready.push(t);
    else warming.push(t);
  }
  return { ready, warming, covered, held, pinned };
}
export function historyTargets(b: Book) {
  if (b.mode !== "market") return [];
  for (const mint of seeds.keys()) {
    if (!seed(b, mint) || b.history[mint].length >= minSamples)
      seeds.delete(mint);
  }
  const { warming, held, pinned } = forecastPlan(b);
  return warming
    .filter(
      (t) =>
        (held.has(t.mint) || pinned.has(t.mint) || ranked(t)) &&
        (seed(b, t.mint)?.retry ?? 0) <= Date.now(),
    )
    .slice(0, 2);
}
