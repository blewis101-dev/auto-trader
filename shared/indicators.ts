import type { Forecast } from "./model";

// Wilder's eight-change RSI, aligned with input indices 8 through n-1.
export function rsi8(prices: number[]) {
  let gain = 0,
    loss = 0;
  const series: number[] = [];
  for (let i = 1; i < prices.length; i++) {
    const change = prices[i] - prices[i - 1];
    const decay = i <= 8 ? 1 : 7 / 8;
    gain = gain * decay + Math.max(change, 0) / 8;
    loss = loss * decay + Math.max(-change, 0) / 8;
    if (i >= 8)
      series.push(gain + loss === 0 ? 50 : (100 * gain) / (gain + loss));
  }
  return series;
}

// This reproduces the original report's directional filter, independent of order execution.
export function reportSignal(
  rsi: number,
  median: number,
  start: number,
  lower = 30,
  threshold = 0.01,
): NonNullable<Forecast["signal"]> {
  const move = (median - start) / start;
  if (rsi < lower && move > threshold) return "Buy";
  if (rsi > 100 - lower && move < -threshold) return "Sell";
  return "Wait";
}

// Compare signals on the same sample. The first observation after inference
// is the decision mark, not a simulated fill. Ignore price movement to that mark.
export function signalComparison(forecasts: Forecast[], stop: number) {
  const rows = forecasts.filter(
    (f) =>
      f.manual === false && f.rsi != null && f.observed?.[0] && f.start > 0,
  );
  type Signal = NonNullable<Forecast["signal"]>;
  const compare = (
    name: string,
    signal: (f: Forecast, mark: number) => Signal,
  ) => {
    let buys = 0,
      sells = 0,
      n = 0,
      correct = 0,
      sum = 0;
    const mints = new Set<string>();
    for (const f of rows) {
      const mark = f.observed![0],
        side = signal(f, mark);
      if (side === "Wait") continue;
      if (side === "Buy") buys++;
      else sells++;
      if (!f.actual) continue;
      mints.add(f.mint);
      const move = (f.actual / mark - 1) * (side === "Buy" ? 1 : -1);
      correct += Number(move > 0);
      sum += move;
      n++;
    }
    return {
      name,
      buys,
      sells,
      n,
      unresolved: buys + sells - n,
      mints: mints.size,
      correct: n ? (100 * correct) / n : null,
      move: n ? (100 * sum) / n : null,
    };
  };
  const hurdle = (pct: number) =>
    compare("Median > " + pct + "%", (f, mark) =>
      f.median > mark * (1 + pct / 100) && f.low > mark * (1 - stop / 100)
        ? "Buy"
        : "Wait",
    );
  return {
    total: rows.length,
    rows: [
      compare("RSI 30/70 · 1% (current)", (f) =>
        reportSignal(f.rsi!, f.median, f.start),
      ),
      compare("RSI 40/60 · 1%", (f) =>
        reportSignal(f.rsi!, f.median, f.start, 40),
      ),
      compare("RSI 30/70 · 0.5%", (f) =>
        reportSignal(f.rsi!, f.median, f.start, 30, 0.005),
      ),
      compare("RSI 40/60 · 0.5%", (f) =>
        reportSignal(f.rsi!, f.median, f.start, 40, 0.005),
      ),
      hurdle(2),
      hurdle(1),
      hurdle(0.5),
    ],
  };
}
