import {
  settings,
  type Decision,
  type Frame,
  SOL,
  stale,
  value,
  type Book,
  type Mode,
  type Token,
  type Forecast,
  type Point,
} from "../shared/model";
import { quote, sandbox } from "./market";

export function openBook(mode: Mode, initial = 10): Book {
  return {
    mode,
    initial,
    cash: Math.round(initial * SOL),
    auto: false,
    session: crypto.randomUUID(),
    rules: settings.parse({
      size: 0.5,
      maxPositions: 4,
      stop: 6,
      target: 12,
      trail: 4,
      slippageBps: 40,
      feeLamports: 10000,
      strategy: "Momentum",
    }),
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

import { setTimeout as delay } from "node:timers/promises";
import { classify } from "./lifecycle";
import {
  budget,
  settle,
  controls,
  qualify,
  exitSignal,
  sellUnits,
  advance,
  fails,
} from "./strategy";
export const interval = (mode: Mode) => (mode === "market" ? 60000 : 5000);
export function note(
  b: Book,
  kind: Decision["kind"],
  reason: string,
  t?: Token,
) {
  const entry = {
    time: Date.now(),
    symbol: t?.symbol ?? "Orbit",
    mint: t?.mint ?? "",
    reason,
    strategy: b.rules.strategy,
    kind,
  };
  b.log = [entry, ...(b.log ?? [])].slice(0, 250);
}
export function observe(f: Forecast, points: Point[]) {
  const i = points.findIndex((p) => p.time === f.time);
  if (i < 0) return false;
  f.observed = points.slice(i + 1, i + 4).map((p) => p.value);
  f.actual = f.observed[2];
  for (const step of f.outlook ?? [])
    step.actual = points[i + step.horizon]?.value;
  return true;
}
export async function fill(
  b: Book,
  mint: string,
  buy: boolean,
  reason: string,
  feeEstimate = 0,
  cancelled = () => false,
) {
  const t = b.tokens.find((t) => t.mint === mint),
    p = b.positions.find((p) => p.mint === mint);
  if (!t || (!buy && !p)) throw Error("Asset or position unavailable");
  const r = b.rules,
    fee = Math.max(feeEstimate, r.feeLamports);
  const v = value(b);
  if (buy) {
    if (stale(t, Date.now()) || t.flags.length)
      throw Error("Screened or stale price");
    if (p || b.positions.length >= r.maxPositions)
      throw Error("Position limit reached");
    if (controls(b, r, Date.now(), v)) throw Error(b.halted);
  }
  const size = buy ? BigInt(budget(b, r, v, t)) : sellUnits(p!, r, reason);
  if (buy && (size < 100000n || Number(size) + fee > b.cash))
    throw Error("Exposure, depth or cash limit");
  const start = Date.now();
  await delay(r.delayMs);
  if (cancelled()) return;
  if (fails(t, start, r.failurePct)) throw Error("Simulated execution failure");
  const result = await quote(t, buy, String(size), b);
  const latency = Date.now() - start;
  if (cancelled()) return;
  if (latency > 12000 || !result || (buy && stale(t, Date.now())))
    throw Error("Expired quote");
  const out = (result * BigInt(10000 - r.slippageBps)) / 10000n;
  const strategy = p?.strategy ?? (reason === "Manual" ? "Manual" : r.strategy);
  settle(
    b,
    t,
    buy ? out : size,
    buy ? Number(size) + fee : Number(out) - fee,
    fee,
    Date.now(),
    reason,
    strategy,
    latency,
    p,
  );
  note(b, buy ? "Buy" : "Exit", reason, t);
}
export async function exits(b: Book, fee: number, cancelled: () => boolean) {
  let ok = true;
  for (const p of b.positions) {
    if (cancelled()) return false;
    const t = b.tokens.find((t) => t.mint === p.mint);
    if (!t || stale(t, Date.now())) {
      note(b, "Error", "Missing mark · " + p.symbol, t);
      ok = false;
      continue;
    }
    const f = b.forecasts.find(
      (f) => f.mint === p.mint && Date.now() - f.time < interval(b.mode) * 1.5,
    );
    const reason = exitSignal(p, t, b.rules, Date.now(), f);
    if (reason)
      try {
        await fill(b, t.mint, false, reason, fee, cancelled);
      } catch {
        note(b, "Error", reason + " exit unavailable", t);
        ok = false;
      }
  }
  return ok;
}
export function absorb(
  b: Book,
  latest: Token[],
  now: number,
  ai?: Frame["ai"],
): Frame {
  const cadence = interval(b.mode);
  const retained = new Set([
    ...(b.watched ?? []),
    ...b.positions.map((p) => p.mint),
    ...(b.arena?.bots.flatMap((bot) => bot.positions.map((p) => p.mint)) ?? []),
  ]);
  b.tokens = [
    ...latest,
    ...b.tokens
      .filter(
        (t) => retained.has(t.mint) && !latest.some((n) => n.mint === t.mint),
      )
      .map((t) => ({
        ...t,
        seen: 0,
        flags: ["Price unavailable"],
        grade: "Restricted" as const,
      })),
  ];
  const available: Forecast[] = [];
  for (const t of latest) {
    const previous = b.history[t.mint] ?? [],
      last = previous.at(-1);
    if (last && now - last.time < cadence * 0.5) {
      classify(b, t, previous, now);
      continue;
    }
    const history = last && now - last.time < cadence * 1.5 ? previous : [];
    const { volume, liquidity, pressure, holders, buyers, solUsd } = t;
    const points = [
      ...history.slice(-119),
      {
        time: now,
        value: t.price,
        volume,
        liquidity,
        pressure,
        holders,
        buyers,
        solUsd,
      },
    ];
    b.history[t.mint] = points;
    t.priorSamples = history.length;
    classify(b, t, points, now);
    for (const f of b.forecasts) {
      if (f.mint !== t.mint || f.time < points[0].time) continue;
      if (f.time === history.at(-1)?.time && (f.generated ?? 0) <= now) {
        // Replay sees only information that was known before the decision.
        const { inputs, actual, observed, outlook, ...prediction } = f;
        const prior = b.forecasts
          .filter(
            (o) =>
              o.mint === t.mint &&
              o.time < f.time &&
              o.actual !== undefined &&
              o.manual === false,
          )
          .slice(0, 30);
        prediction.reliability = {
          resolved: prior.length,
          correct: prior.filter(
            (o) =>
              Math.sign(o.median - o.start) === Math.sign(o.actual! - o.start),
          ).length,
        };
        available.push(prediction);
      }
      observe(f, points);
    }
  }
  for (const [key, series] of Object.entries(b.history))
    if (now - (series.at(-1)?.time ?? 0) > cadence * 3) delete b.history[key];
  b.registry = Object.fromEntries(
    Object.entries(b.registry ?? {})
      .filter(([, r]) => now - r.seen < 7 * 86400000)
      .sort((a, c) => c[1].seen - a[1].seen)
      .slice(0, 3000),
  );
  b.updated = now;
  b.tick++;
  b.message = b.warnings?.join(" · ") ?? "";
  const frame = {
    ai,
    time: now,
    mode: b.mode,
    tokens: b.tokens,
    forecasts: available,
    cadence,
  };
  if (b.arena?.enabled) {
    advance(b.arena, frame);
    if (
      b.arena.bots.some((bot) => bot.strategy === "AI-assisted" && bot.pending)
    ) {
      b.arena.requested = now;
      b.arena.reviews = (b.arena.reviews ?? 0) + 1;
    }
  }
  return frame;
}
export async function automate(
  b: Book,
  frame: Frame,
  fee: number,
  cancelled: () => boolean,
) {
  if (!b.auto) return;
  const ready = await exits(b, fee, cancelled);
  controls(b, b.rules, Date.now(), value(b));
  if (!ready || cancelled() || b.halted) {
    note(b, "Skip", b.halted || "Waiting for safe exit conditions");
    return;
  }
  const signals = new Map(frame.forecasts.map((f) => [f.mint, f]));
  const candidates = [];
  for (const t of b.tokens) {
    const reason = stale(t, Date.now())
      ? "Stale"
      : qualify(
          b,
          t,
          b.rules,
          Date.now(),
          b.rules.strategy,
          signals.get(t.mint),
        );
    if (reason) note(b, "Skip", reason, t);
    else candidates.push(t);
  }
  if (b.rules.strategy === "Control")
    candidates.sort((a, c) => a.mint.localeCompare(c.mint));
  const t = candidates[0];
  if (t)
    try {
      await fill(b, t.mint, true, b.rules.strategy, fee, cancelled);
    } catch (e) {
      note(
        b,
        "Error",
        e instanceof Error && e.constructor === Error
          ? e.message
          : "Quote unavailable",
        t,
      );
    }
}
