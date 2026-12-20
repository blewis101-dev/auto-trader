import { z } from "zod";
export const settings = z.object({
  size: z.number().min(0.001).max(100),
  maxPositions: z.int().min(1).max(10),
  stop: z.number().min(0.1).max(90),
  target: z.number().min(0.1).max(500),
  trail: z.number().min(0.1).max(99),
  slippageBps: z.int().min(0).max(500),
  feeLamports: z.int().min(5000).max(10000000),
  strategy: z.enum(["Momentum", "Chronos"]),
});
export type Rules = z.infer<typeof settings>;
export const mode = z.enum(["sandbox", "market"]);
export type Mode = z.infer<typeof mode>;
const mint = z.string().min(1).max(64);
export const command = z.discriminatedUnion("type", [
  z.object({ type: z.literal("select"), mode }),
  z.object({ type: z.literal("auto"), enabled: z.boolean() }),
  z.object({ type: z.literal("rules"), rules: settings }),
  z.object({ type: z.literal("buy"), mint }),
  z.object({ type: z.literal("sell"), mint }),
  z.object({ type: z.literal("review"), mint }),
  z.object({ type: z.literal("watch"), mint }),
  z.object({ type: z.literal("unwatch"), mint }),
  z.object({ type: z.literal("forecast"), mint }),
  z.object({ type: z.literal("reset"), sol: z.number().min(0.01).max(10000) }),
]);
export type Command = z.infer<typeof command>;
export interface Token {
  discovery?: string[];
  mint: string;
  symbol: string;
  name: string;
  decimals: number;
  price: number;
  liquidity: number;
  organic: number;
  change: number;
  flags: string[];
  seen: number;
  icon?: string;
  created?: string;
}
export interface Position {
  mint: string;
  symbol: string;
  units: string;
  cost: number;
  peak: number;
  opened: number;
  strategy: string;
}
export interface Fill {
  time: number;
  side: "Buy" | "Sell";
  mint: string;
  symbol: string;
  units: string;
  sol: number;
  fee: number;
  pnl?: number;
  reason: string;
  strategy: string;
  latency: number;
}
export interface Point {
  time: number;
  value: number;
}
export interface Forecast {
  inputs?: number[];
  observed?: number[];
  rsi?: number;
  signal?: "Buy" | "Sell" | "Wait";
  source?: "pool" | "samples";
  count?: number;
  steps?: { low: number; median: number; high: number }[];
  mint: string;
  symbol: string;
  time: number;
  start: number;
  low: number;
  median: number;
  high: number;
  actual?: number;
}
export interface Book {
  watched?: string[];
  mode: Mode;
  initial: number;
  cash: number;
  auto: boolean;
  rules: Rules;
  tokens: Token[];
  positions: Position[];
  fills: Fill[];
  equity: Point[];
  history: Record<string, Point[]>;
  forecasts: Forecast[];
  message: string;
  updated: number;
  slot?: number;
  tick: number;
  review?: { mint: string; text: string; time: number };
  model: string;
}
export const SOL = 1e9;
export const mark = (p: Position, t: Token) =>
  (Number(p.units) * t.price) / 10 ** t.decimals;
export const value = (b: Book) =>
  b.cash / SOL +
  b.positions.reduce((s, p) => {
    const t = b.tokens.find((t) => t.mint === p.mint);
    return s + (t ? mark(p, t) : 0);
  }, 0);
export const stale = (t: Token, now: number) => now - t.seen > 90000;
export type Snapshot = {
  book: Book;
  forecasting?: string;
  agentReady: boolean;
  busy: boolean;
};
