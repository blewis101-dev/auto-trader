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
): NonNullable<Forecast["signal"]> {
  const move = (median - start) / start;
  if (rsi < 30 && move > 0.01) return "Buy";
  if (rsi > 70 && move < -0.01) return "Sell";
  return "Wait";
}
