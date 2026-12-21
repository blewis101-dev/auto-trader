import { z } from "zod";
export const strategies = [
  "Momentum",
  "Chronos",
  "Chronos + RSI",
  "Second pump",
  "Chronos + Volume",
  "Combined",
  "Control",
] as const;
export type Strategy = (typeof strategies)[number];
export const arenaStrategies = [
  ...strategies,
  "Quantitative",
  "AI-assisted",
  "Adaptive",
] as const;
export type ArenaStrategy = (typeof arenaStrategies)[number];
export interface Opportunity {
  predicted: boolean;
  mint: string;
  symbol: string;
  score: number;
  upside: number;
  downside: number;
  cost: number;
  accuracy: number;
  resolved: number;
}
export interface Advisory {
  incomplete?: boolean;
  tokens?: number;
  origin: number;
  completed: number;
  model: string;
  elapsed: number;
  calls: number;
  selected?: string;
  notes: string[];
}
export const horizons = [1, 3, 5, 15, 30, 60] as const;
export const settings = z.object({
  size: z.number().min(0.001).max(100),
  maxPositions: z.int().min(1).max(10),
  stop: z.number().min(0.1).max(90),
  target: z.number().min(0.1).max(500),
  trail: z.number().min(0.1).max(99),
  slippageBps: z.int().min(0).max(500),
  feeLamports: z.int().min(5000).max(10000000),
  strategy: z.enum(strategies),
  riskPct: z.number().min(0.1).max(10).default(1),
  exposure: z.number().min(1).max(100).default(40),
  dailyLoss: z.number().min(0.1).max(100).default(5),
  maxDrawdown: z.number().min(0.1).max(100).default(15),
  lossStreak: z.int().min(1).max(30).default(4),
  maxMinutes: z.int().min(1).max(1440).default(60),
  cooldown: z.int().min(0).max(1440).default(5),
  partialPct: z.int().min(0).max(90).default(50),
  breakEven: z.number().min(0).max(100).default(4),
  delayMs: z.int().min(0).max(5000).default(350),
  failurePct: z.number().min(0).max(50).default(0),
});
export type Rules = z.infer<typeof settings>;
export const mode = z.enum(["sandbox", "market"]);
export type Mode = z.infer<typeof mode>;
const mint = z.string().min(1).max(64);
export const command = z.discriminatedUnion("type", [
  z.object({ type: z.literal("select"), mode }),
  z.object({ type: z.literal("auto"), enabled: z.boolean() }),
  z.object({ type: z.literal("pause") }),
  z.object({ type: z.literal("arena"), enabled: z.boolean() }),
  z.object({ type: z.literal("restartArena") }),
  z.object({
    type: z.literal("replay"),
    limit: z.int().min(10).max(1000000),
    split: z.int().min(0).max(90),
    costs: z.number().min(1).max(5),
  }),
  z.object({
    type: z.literal("report"),
    kind: z.enum(["Daily", "Post-trade", "Strategy"]),
  }),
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
  priorSamples?: number;
  art?: string;
  pool?: string;
  volume?: number;
  pressure?: number;
  holders?: number;
  buyers?: number;
  solUsd?: number;
  creator?: string;
  graduated?: string;
  concentration?: number;
  grade?: "Eligible" | "Observation" | "Restricted" | "Rejected";
  identity?: string;
  stage?: string;
  acceleration?: number;
  volatility?: number;
  growth?: number;
  retention?: number;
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
  partial?: boolean;
  partialProfit?: number;
  source?: string;
  entryLiquidity?: number;
  mint: string;
  symbol: string;
  units: string;
  cost: number;
  peak: number;
  opened: number;
  strategy: string;
}
export interface Fill {
  heldMs?: number;
  partial?: boolean;
  source?: string;
  tradeProfit?: number;
  explanation?: string;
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
  volume?: number;
  pressure?: number;
  liquidity?: number;
  holders?: number;
  buyers?: number;
  solUsd?: number;
  time: number;
  value: number;
}
export interface Forecast {
  reliability?: { correct: number; resolved: number };
  features?: string[];
  manual?: boolean;
  generated?: number;
  sourceGroup?: string;
  ageHours?: number;
  depth?: number;
  outlook?: {
    horizon: number;
    median: number;
    low: number;
    high: number;
    actual?: number;
  }[];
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
export interface Ledger {
  initial: number;
  cash: number;
  positions: Position[];
  fills: Fill[];
  equity: Point[];
  day?: string;
  dayStart?: number;
  peakValue?: number;
  worst?: number;
  halted?: string;
  consecutive?: number;
}
export interface Bot extends Ledger {
  joined?: number;
  shortlist?: Opportunity[];
  basis?: string;
  breakdown?: Partial<
    Record<
      "skipped" | "failed",
      Record<string, { count: number; time: number; example?: string }>
    >
  >;
  metrics?: ReturnType<typeof import("./research").performanceOf>;
  strategy: ArenaStrategy;
  reason: string;
  skipped: number;
  failed: number;
  pending?: { mint: string; time: number; reason: string };
}
export interface Decision {
  time: number;
  symbol: string;
  mint: string;
  reason: string;
  strategy: string;
  kind: "Skip" | "Buy" | "Exit" | "Error" | "Info";
}
export interface Identity {
  art?: string;
  mint: string;
  name: string;
  symbol: string;
  icon?: string;
  creator?: string;
  created?: string;
  seen: number;
  lastRank: number;
  liquidity: number;
}
export interface Arena {
  regime?: string;
  advisory?: Advisory;
  requested?: number;
  reviews?: number;
  calls?: number;
  enabled: boolean;
  lastRecovery?: number;
  recoveries?: number;
  started: number;
  bots: Bot[];
  ticks: number;
  rules: Rules;
}
export interface Book extends Ledger {
  session?: string;
  arena?: Arena;
  log?: Decision[];
  registry?: Record<string, Identity>;
  reports?: { time: number; kind: string; text: string }[];
  lastBatch?: string[];
  warnings?: string[];
  queued?: number;
  cpuMs?: number;
  inferenceMs?: number;
  priorityFee?: number;
  watched?: string[];
  mode: Mode;
  auto: boolean;
  rules: Rules;
  tokens: Token[];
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
export interface ChronosActivity {
  phase: "idle" | "history" | "model";
  active: string[];
  ready: string[];
  warming: string[];
  covered: string[];
  missed: number;
  historyRetryAt: number;
}
export type Snapshot = {
  chronos: ChronosActivity;
  health?: {
    storage: string;
    detail: string;
    retention: number;
    latencies: Record<string, number>;
    failures: Record<string, number>;
    updated: Record<string, number>;
    active: string[];
    queue: number;
    batchSize: number;
    frames: number;
    oldestFrame?: number;
    lastFrame?: number;
    bootTime: number;
    supervised: boolean;
  };
  book: Book;
  forecasting?: string;
  agentReady: boolean;
  router: {
    configured: boolean;
    model: string;
    busy: boolean;
    interval: number;
    runtime: string;
  };
  busy: boolean;
};
export interface Frame {
  ai?: { status: string; advisory?: Advisory };
  mode: Mode;
  time: number;
  tokens: Token[];
  forecasts: Forecast[];
  cadence: number;
}
export interface Replay {
  arena: Arena;
  first: number;
  last: number;
  count: number;
  split: number;
  costs: number;
}
