import {
  SOL,
  type Arena,
  type Rules,
  type Forecast,
  type Opportunity,
  type Strategy,
  type Token,
} from "../shared/model";

const unit = (v: number) => Math.max(0, Math.min(1, v));
export function opportunity(
  t: Token,
  f: Forecast | undefined,
  r: Rules,
  costs = 1,
): Opportunity {
  const upside = f ? 100 * (f.median / t.price - 1) : 0;
  const downside = f ? Math.max(0, 100 * (1 - f.low / t.price)) : r.stop;
  const { correct = 0, resolved = 0 } = f?.reliability ?? {};
  // Four neutral observations temper small samples.
  const accuracy = (correct + 2) / (resolved + 4);
  const impact = (r.size * (t.solUsd ?? 150)) / Math.max(1, t.liquidity / 2);
  const cost =
    200 *
    costs *
    (0.003 + r.slippageBps / 10000 + impact + r.feeLamports / (SOL * r.size));
  const score =
    30 * unit((upside - cost) / 5) +
    15 * unit(1 - downside / r.stop) +
    15 * accuracy +
    10 * unit(t.liquidity / 500000) +
    10 * unit(t.organic / 100) +
    10 * unit(t.pressure ?? 0) +
    10 * unit((t.acceleration ?? 0) / 2);
  return {
    predicted: !!f,
    mint: t.mint,
    symbol: t.symbol,
    upside,
    downside,
    accuracy,
    resolved,
    cost,
    score: Math.round(score * 10) / 10,
  };
}
export function marketRegime(tokens: Token[]) {
  const pool = tokens.filter(
    (t) =>
      !t.flags.length &&
      (t.mint.startsWith("demo-") ||
        t.discovery?.some((x) => x === "Organic" || x === "Trending")),
  );
  if (pool.length < 3) return "Thin";
  const breadth = pool.filter((t) => t.change > 0).length / pool.length;
  const volatility =
    pool.reduce((s, t) => s + (t.volatility ?? 0), 0) / pool.length;
  if (breadth < 0.3) return "Defensive";
  if (volatility >= 3) return "Speculative";
  return breadth >= 0.6 ? "Rising" : "Mixed";
}
export function adaptiveChoice(a: Arena, regime: string) {
  const choices: Strategy[] =
    regime === "Rising"
      ? ["Momentum", "Combined", "Chronos + Volume"]
      : regime === "Speculative"
        ? ["Second pump", "Combined", "Chronos + Volume"]
        : ["Chronos", "Chronos + RSI", "Second pump"];
  const results = choices.map((strategy) => {
    const bot = a.bots.find((b) => b.strategy === strategy)!;
    const closed = bot.fills
      .filter((f) => f.tradeProfit !== undefined)
      .slice(0, 20);
    const mean =
      closed.reduce((s, f) => s + f.tradeProfit!, 0) / (closed.length + 5);
    return { strategy, mean, n: closed.length };
  });
  return results.sort((x, y) => y.mean - x.mean)[0];
}
