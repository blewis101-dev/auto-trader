import { SOL, mark, type Ledger, type Forecast, type Bot } from "./model";

export function performanceOf(b: Ledger) {
  const trades = b.fills.filter((f) => f.side === "Sell" && !f.partial);
  const gains = trades.map((f) => f.tradeProfit ?? f.pnl ?? 0);
  const sum = (xs: number[]) => xs.reduce((a, x) => a + x, 0);
  const wins = gains.filter((n) => n > 0),
    losses = gains.filter((n) => n < 0);
  const v = b.equity.at(-1)?.value ?? b.initial;
  const returns = b.equity
    .slice(1)
    .map((p, i) => p.value / b.equity[i].value - 1)
    .filter(Number.isFinite);
  const mean = sum(returns) / returns.length;
  const sigma = Math.sqrt(
    sum(returns.map((n) => (n - mean) ** 2)) / returns.length,
  );
  return {
    v,
    net: v - b.initial,
    pct: 100 * (v / b.initial - 1),
    n: gains.length,
    win: gains.length ? (100 * wins.length) / gains.length : null,
    factor: losses.length ? sum(wins) / -sum(losses) : null,
    expected: gains.length ? sum(gains) / gains.length : null,
    fees: sum(b.fills.map((f) => f.fee)),
    drawdown: b.worst ?? 0,
    minutes: trades.length
      ? sum(trades.map((f) => f.heldMs ?? 0)) / 60000 / trades.length
      : null,
    ratio: sigma ? mean / sigma : null,
  };
}
export function forecastQuality(forecasts: Forecast[], horizon: number) {
  let n = 0,
    correct = 0,
    covered = 0,
    error = 0,
    baseline = 0,
    edge = 0,
    total = 0;
  for (const f of forecasts) {
    const step =
      f.outlook?.find((o) => o.horizon === horizon) ??
      (horizon === 3 ? f : undefined);
    if (!step) continue;
    total++;
    if (!step.actual) continue;
    n++;
    const { actual, low, high, median } = step;
    correct += Number(
      Math.sign(median - f.start) === Math.sign(actual - f.start),
    );
    covered += Number(actual >= low && actual <= high);
    error += Math.abs(median - actual) / actual;
    baseline += Math.abs(f.start - actual) / actual;
    edge += (actual / f.start - 1) * Math.sign(median - f.start);
  }
  return {
    n,
    total,
    correct: (100 * correct) / n,
    covered: (100 * covered) / n,
    error: (100 * error) / n,
    baseline: (100 * baseline) / n,
    edge: (100 * edge) / n,
  };
}
export const describe: Record<Bot["strategy"], string> = {
  Quantitative:
    "Ranks screened predictions by upside after estimated costs, downside, forecast history, liquidity and order flow. Requires a score of 55 out of 100.",
  "AI-assisted":
    "Uses the quantitative shortlist. OpenRouter specialists can veto or reorder up to three candidates. Only a timely review can pass a queued paper entry. No key means no new entries.",
  Adaptive:
    "Selects a strategy using market breadth, volatility and past closed trades. Ranks qualifying tokens by the quantitative score and sits out defensive markets.",
  Momentum:
    "Enters on a 2–15% move over five minutes, or five synthetic steps.",
  Chronos: "Requires a median over +2% and the lower quantile above the stop.",
  "Chronos + RSI":
    "Requires the chart Buy signal. The chart Sell signal also closes the position.",
  "Second pump":
    "Looks for recovery after a surge, pullback and consolidation, with retained liquidity and renewed activity.",
  "Chronos + Volume":
    "Requires the Chronos condition and an accelerating volume window.",
  Combined:
    "Requires Chronos plus rising volume, positive buy pressure and momentum or a second breakout.",
  Control:
    "Buys the first screened mint in lexical order without a price signal. Same risk rules as other bots.",
};
