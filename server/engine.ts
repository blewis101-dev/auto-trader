import {
  mark,
  SOL,
  stale,
  value,
  type Book,
  type Mode,
  type Token,
  type Forecast,
  type Point,
} from "../shared/model";
import { discover, sandbox, quote } from "./market";

export function openBook(mode: Mode, initial = 10): Book {
  return {
    mode,
    initial,
    cash: Math.round(initial * SOL),
    auto: false,
    rules: {
      size: 0.5,
      maxPositions: 4,
      stop: 6,
      target: 12,
      trail: 4,
      slippageBps: 40,
      feeLamports: 10000,
      strategy: "Momentum",
    },
    tokens: mode === "sandbox" ? sandbox(0) : [],
    positions: [],
    fills: [],
    history: {},
    equity: [{ time: Date.now(), value: initial }],
    forecasts: [],
    message: "",
    model: "Waiting for 15 samples",
    updated: 0,
    tick: 0,
  };
}

export function record(b: Book) {
  b.equity.push({ time: Date.now(), value: value(b) });
  b.equity = b.equity.slice(-10000);
}

export async function fill(
  b: Book,
  mint: string,
  buy: boolean,
  reason: string,
) {
  const t = b.tokens.find((t) => t.mint === mint);
  const p = b.positions.find((p) => p.mint === mint);
  if (!t || (!buy && !p)) throw Error("Asset or position unavailable");
  const rules = b.rules,
    fee = rules.feeLamports,
    size = Math.round(rules.size * SOL);
  if (buy) {
    if (stale(t, Date.now()) || t.flags.length)
      throw Error("Stale or screened asset");
    if (p || b.positions.length >= rules.maxPositions)
      throw Error("Already held or position limit reached");
    if (size + fee > b.cash) throw Error("Insufficient paper balance");
  }
  const start = Date.now();
  const result = await quote(t, buy, buy ? String(size) : p!.units, b);
  const latency = Date.now() - start;
  const out = (result * BigInt(10000 - rules.slippageBps)) / 10000n;
  if (out <= 0n || latency > 7000) throw Error("Empty or expired quote");
  const sol = buy ? size + fee : Number(out) - fee;
  if (
    !Number.isSafeInteger(sol) ||
    sol <= 0 ||
    !Number.isSafeInteger(b.cash + sol)
  )
    throw Error("Invalid fill or fees exceed proceeds");
  const units = buy ? String(out) : p!.units;
  const strategy =
    p?.strategy ?? (reason === "Manual" ? "Manual" : rules.strategy);
  if (buy) {
    b.cash -= sol;
    b.positions.push({
      mint,
      symbol: t.symbol,
      units,
      cost: sol,
      peak: sol / SOL,
      opened: Date.now(),
      strategy,
    });
  } else {
    b.cash += sol;
    b.positions = b.positions.filter((p) => p.mint !== mint);
  }
  b.fills.unshift({
    time: Date.now(),
    mint,
    symbol: t.symbol,
    side: buy ? "Buy" : "Sell",
    units,
    sol: sol / SOL,
    fee: fee / SOL,
    pnl: buy ? undefined : (sol - p!.cost) / SOL,
    reason,
    strategy,
    latency,
  });
}

function signal(b: Book, t: Token) {
  if (b.mode === "market" && !t.discovery?.length) return false;
  if (
    t.flags.length ||
    stale(t, Date.now()) ||
    b.positions.some((p) => p.mint === t.mint)
  )
    return false;
  if (b.rules.strategy === "Momentum") return t.change >= 2 && t.change <= 15;
  const f = b.forecasts.find((f) => f.mint === t.mint);
  return (
    f &&
    f.time === b.history[t.mint]?.at(-2)?.time &&
    f.median > t.price * 1.02 &&
    f.low > t.price * (1 - b.rules.stop / 100)
  );
}

async function automate(b: Book) {
  const { stop, target, trail } = b.rules;
  const errors: string[] = [];
  for (const p of b.positions) {
    const t = b.tokens.find((t) => t.mint === p.mint);
    if (!t || stale(t, Date.now())) {
      errors.push(p.symbol + " mark unavailable");
      continue;
    }
    const current = mark(p, t);
    p.peak = Math.max(current, p.peak);
    const change = ((current * SOL) / p.cost - 1) * 100;
    const reason =
      change <= -stop
        ? "Stop loss"
        : change >= target
          ? "Take profit"
          : current <= p.peak * (1 - trail / 100)
            ? "Trailing stop"
            : "";
    if (reason)
      try {
        await fill(b, p.mint, false, reason);
      } catch {
        errors.push(p.symbol + " exit failed");
      }
  }
  const candidate = b.tokens.find(
    (t) =>
      signal(b, t) &&
      !b.fills.some((f) => f.mint === t.mint && f.time >= b.updated),
  );
  if (
    !errors.length &&
    candidate &&
    b.positions.length < b.rules.maxPositions &&
    b.cash >= Math.round(b.rules.size * SOL) + b.rules.feeLamports
  ) {
    try {
      await fill(b, candidate.mint, true, b.rules.strategy);
    } catch {
      errors.push(candidate.symbol + " entry failed");
    }
  }
  b.message = errors.join(" · ");
}

export const interval = (mode: Mode) => (mode === "market" ? 60000 : 5000);
// Compare only samples in the same continuous window as this forecast.
export function observe(f: Forecast, points: Point[]) {
  const origin = points.findIndex((p) => p.time === f.time);
  if (origin < 0) return false;
  f.observed = points.slice(origin + 1, origin + 4).map((p) => p.value);
  f.actual = f.observed[2];
  return true;
}
export async function tick(b: Book) {
  const latest = b.mode === "market" ? await discover(b) : sandbox(b.tick + 1);
  const now = Date.now();
  b.tick++;
  b.tokens = [
    ...latest,
    ...b.tokens
      .filter(
        (t) =>
          (b.positions.some((p) => p.mint === t.mint) ||
            b.watched?.includes(t.mint)) &&
          !latest.some((n) => n.mint === t.mint),
      )
      .map((t) => ({ ...t, seen: 0, flags: ["Price unavailable"] })),
  ];
  b.history = Object.fromEntries(
    latest.map((t) => {
      const previous = b.history[t.mint] ?? [];
      const last = previous.at(-1);
      const history =
        last &&
        now - last.time < interval(b.mode) * 1.5 &&
        now - last.time > interval(b.mode) * 0.5
          ? previous
          : [];
      const points = [...history.slice(-119), { time: now, value: t.price }];
      for (const f of b.forecasts) {
        if (
          f.mint === t.mint &&
          f.actual === undefined &&
          f.time >= (points.at(-4) ?? points[0]).time
        )
          observe(f, points);
      }
      return [t.mint, points];
    }),
  );
  b.updated = now;
  b.message = "";
  if (b.auto) await automate(b);
  record(b);
}
