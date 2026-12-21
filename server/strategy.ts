import {
  strategies,
  SOL,
  mark,
  type Bot,
  type Arena,
  type Token,
  type Frame,
  type Ledger,
  type Rules,
  type Position,
  type Strategy,
  type Forecast,
  type Fill,
  type Replay,
} from "../shared/model";

export const ranked = (t: Token) =>
  t.discovery?.some((s) => s === "Organic" || s === "Trending");
export const source = (t: Token) => t.discovery?.join(" + ") || "Tracked";
export const equity = (b: Ledger, tokens: Token[]) =>
  b.cash / SOL +
  b.positions.reduce((v, p) => {
    const t = tokens.find((t) => t.mint === p.mint);
    return v + (t ? mark(p, t) : p.cost / SOL);
  }, 0);

export function controls(b: Ledger, r: Rules, now: number, v: number) {
  const day = new Date(now).toISOString().slice(0, 10);
  if (b.day !== day) {
    b.day = day;
    b.dayStart = v;
    b.consecutive = 0;
  }
  b.peakValue = Math.max(b.peakValue ?? b.initial, v);
  const draw = 100 * (1 - v / b.peakValue);
  b.worst = Math.max(b.worst ?? 0, draw);
  b.halted =
    draw >= r.maxDrawdown
      ? "Drawdown limit"
      : v <= (b.dayStart ?? v) * (1 - r.dailyLoss / 100)
        ? "Daily loss limit"
        : (b.consecutive ?? 0) >= r.lossStreak
          ? "Loss streak limit"
          : "";
  return b.halted;
}
function limits(b: Ledger, r: Rules, v: number, t: Token) {
  const risk = (v * r.riskPct) / (r.stop + (2 * r.slippageBps) / 100);
  const room = (v * r.exposure) / 100 - (v - b.cash / SOL);
  const depth = (t.liquidity / (t.solUsd || 150)) * 0.005;
  return {
    "Order size": r.size,
    "Risk budget": risk,
    "Exposure limit": room,
    "Pool liquidity": depth,
    "Available cash": (b.cash - r.feeLamports) / SOL,
  };
}
export function budget(b: Ledger, r: Rules, v: number, t: Token) {
  return Math.max(
    0,
    Math.floor(Math.min(...Object.values(limits(b, r, v, t))) * SOL),
  );
}
export function qualify(
  b: Ledger,
  t: Token,
  r: Rules,
  time: number,
  strategy: Strategy,
  f?: Forecast,
) {
  if (t.flags.length) return t.flags[0];
  if (!t.mint.startsWith("demo-") && !ranked(t)) return "Outside rankings";
  if (b.halted) return b.halted;
  if (b.positions.some((p) => p.mint === t.mint)) return "Already held";
  if (b.positions.length >= r.maxPositions) return "Position cap";
  const closed = b.fills.find((a) => a.mint === t.mint && a.side === "Sell");
  if (closed && time - closed.time < r.cooldown * 60000) return "Cooldown";
  const momentum = t.change >= 2 && t.change <= 15;
  if (strategy === "Control") return "";
  if (strategy === "Momentum") return momentum ? "" : "Momentum outside 2–15%";
  if (strategy === "Second pump")
    return t.stage === "Breakout" ? "" : "Awaiting second breakout";
  if (!f)
    return t.priorSamples !== undefined && t.priorSamples < 15
      ? "Fewer than 15 prior samples"
      : "No timely forecast";
  if (strategy === "Chronos + RSI")
    return f.signal === "Buy" ? "" : "RSI and forecast disagree";
  if (f.median <= t.price * 1.02) return "Median below entry hurdle";
  if (f.low <= t.price * (1 - r.stop / 100)) return "Downside exceeds stop";
  if (strategy === "Chronos") return "";
  if ((t.acceleration ?? 0) < 1.15) return "Volume below 1.15×";
  if (
    strategy === "Combined" &&
    (!(momentum || t.stage === "Breakout") || (t.pressure ?? 0) < 0.55)
  )
    return "Waiting for trend and buying pressure";
  return "";
}
export function exitSignal(
  p: Position,
  t: Token,
  r: Rules,
  time: number,
  f?: Forecast,
) {
  const v = mark(p, t);
  p.peak = Math.max(v, p.peak);
  const change = 100 * ((v * SOL) / p.cost - 1);
  if (change <= -r.stop) return "Stop loss";
  if (
    r.breakEven &&
    p.peak >= (p.cost / SOL) * (1 + r.breakEven / 100) &&
    change <= 0
  )
    return "Break-even";
  if (v <= p.peak * (1 - r.trail / 100)) return "Trailing stop";
  if (time - p.opened >= r.maxMinutes * 60000) return "Holding limit";
  if (p.entryLiquidity && t.liquidity < p.entryLiquidity * 0.45)
    return "Liquidity deterioration";
  if (p.strategy === "Chronos + RSI" && f?.signal === "Sell") return "RSI exit";
  if (r.partialPct && !p.partial && change >= r.target / 2)
    return "Partial target";
  return change >= r.target ? "Take profit" : "";
}
export function sellUnits(p: Position, r: Rules, reason: string) {
  const all = BigInt(p.units);
  const part = (all * BigInt(r.partialPct)) / 100n;
  return reason === "Partial target" && part ? part : all;
}
export function settle(
  b: Ledger,
  t: Token,
  units: bigint,
  amount: number,
  fee: number,
  time: number,
  reason: string,
  strategy: string,
  latency: number,
  position?: Position,
) {
  if (
    !Number.isSafeInteger(amount) ||
    amount <= 0 ||
    units <= 0n ||
    !Number.isSafeInteger(b.cash + amount)
  )
    throw Error("Invalid simulated fill");
  const f: Fill = {
    time,
    side: position ? "Sell" : "Buy",
    mint: t.mint,
    symbol: t.symbol,
    units: String(units),
    sol: amount / SOL,
    fee: fee / SOL,
    reason,
    strategy,
    latency,
    source: position?.source ?? source(t),
    explanation: [
      t.stage,
      "Δ " + t.change.toFixed(2) + "%",
      "liquidity $" + Math.round(t.liquidity),
      t.acceleration !== undefined
        ? "volume " + t.acceleration.toFixed(2) + "×"
        : "",
    ]
      .filter(Boolean)
      .join(" · "),
  };
  if (position) {
    const p = position,
      all = BigInt(p.units);
    if (units > all) throw Error("Position changed");
    const basis = Number((BigInt(p.cost) * units) / all);
    f.pnl = (amount - basis) / SOL;
    f.heldMs = time - p.opened;
    b.cash += amount;
    if (units < all) {
      p.units = String(all - units);
      p.cost -= basis;
      p.peak *= Number(all - units) / Number(all);
      p.partial = f.partial = true;
      p.partialProfit = (p.partialProfit ?? 0) + f.pnl;
    } else {
      f.tradeProfit = (p.partialProfit ?? 0) + f.pnl;
      b.consecutive = f.tradeProfit < 0 ? (b.consecutive ?? 0) + 1 : 0;
      b.positions = b.positions.filter((o) => o !== p);
    }
  } else {
    if (b.cash < amount) throw Error("Insufficient balance");
    b.cash -= amount;
    b.positions.push({
      mint: t.mint,
      symbol: t.symbol,
      units: String(units),
      cost: amount,
      peak: amount / SOL,
      opened: time,
      strategy,
      source: f.source,
      entryLiquidity: t.liquidity,
    });
  }
  b.fills.unshift(f);
  return f;
}
export function createArena(
  initial: number,
  rules: Rules,
  time = Date.now(),
): Arena {
  return {
    started: time,
    enabled: false,
    ticks: 0,
    rules: { ...rules },
    bots: strategies.map((strategy) => ({
      strategy,
      initial,
      cash: Math.round(initial * SOL),
      positions: [],
      fills: [],
      equity: [{ time, value: initial }],
      reason: "Ready",
      skipped: 0,
      failed: 0,
    })),
  };
}
// Same deterministic execution stress for every portfolio at a given time and mint.
export function fails(t: Token, time: number, pct: number) {
  let n = String(time) + t.mint,
    h = 2166136261;
  for (const c of n) h = Math.imul(h ^ c.charCodeAt(0), 16777619);
  return (h >>> 0) % 10000 < pct * 100;
}
function countReason(
  b: Bot,
  kind: "skipped" | "failed",
  reason: string,
  time: number,
  example?: string,
) {
  const buckets = ((b.breakdown ??= {})[kind] ??= {});
  buckets[reason] = { count: (buckets[reason]?.count ?? 0) + 1, time, example };
  b[kind]++;
}

function groupReason(reason: string) {
  if (reason.startsWith("Shared identity")) return "Shared token identity";
  if (reason.startsWith("Review extension"))
    return "Token extension requires review";
  return reason;
}

// Attribute one skip per cycle to the furthest gate reached by any candidate.
function skipReason(
  b: Bot,
  r: Rules,
  rejections: { token: Token; reason: string }[],
) {
  if (b.halted) return b.halted;
  if (b.positions.length >= r.maxPositions) return "Position cap";
  const groups = new Map<string, number>();
  let best = -1;
  for (const { token, reason } of rejections) {
    const stage = token.flags.length
      ? 0
      : reason === "Outside rankings"
        ? 1
        : ["Already held", "Cooldown"].includes(reason)
          ? 2
          : ["Fewer than 15 prior samples", "No timely forecast"].includes(
                reason,
              )
            ? 3
            : 4;
    if (stage < best) continue;
    if (stage > best) {
      groups.clear();
      best = stage;
    }
    const key = groupReason(reason);
    groups.set(key, (groups.get(key) ?? 0) + 1);
  }
  return (
    [...groups].sort(([a, x], [b, y]) => y - x || a.localeCompare(b))[0]?.[0] ??
    "No fresh market prices"
  );
}

export function advance(a: Arena, frame: Frame, costs = 1) {
  const { tokens, time, forecasts } = frame,
    r = a.rules;
  const fee = Math.ceil(r.feeLamports * costs);
  const ordered = tokens
    .filter((t) => time - t.seen < frame.cadence * 1.5 && t.seen > 0)
    .sort((x, y) => x.mint.localeCompare(y.mint));
  const signals = new Map(forecasts.map((f) => [f.mint, f]));
  a.ticks++;
  for (const b of a.bots) {
    const missing = b.positions.some(
      (p) => !ordered.some((t) => t.mint === p.mint),
    );
    const before = equity(b, tokens);
    if (!missing) controls(b, r, time, before);
    const simulate = (t: Token, reason: string, p?: Position) => {
      const amount = p
        ? sellUnits(p, r, reason)
        : BigInt(budget(b, r, before, t));
      const size = p
        ? (Number(amount) * t.price) / 10 ** t.decimals
        : Number(amount) / SOL;
      const impact = (size * (t.solUsd ?? 150)) / Math.max(1, t.liquidity / 2);
      const haircut =
        (1 - (r.slippageBps / 10000 + 0.003) * costs) / (1 + impact * costs);
      const proceeds = p
        ? Math.floor(size * haircut * SOL) - fee
        : Number(amount) + fee;
      const units = p
        ? amount
        : BigInt(Math.floor((size * haircut * 10 ** t.decimals) / t.price));
      let failure = "";
      if (fails(t, time, r.failurePct)) failure = "Simulated execution failure";
      else if (haircut <= 0) failure = "Execution costs exceed output";
      else if (proceeds <= 0) failure = "Sale proceeds below fees";
      else if (!p && proceeds > b.cash)
        failure = "Insufficient cash after fees";
      else if (!p && amount < 100000n) {
        const smallest = Object.entries(limits(b, r, before, t)).sort(
          (a, c) => a[1] - c[1],
        )[0][0];
        failure = smallest + " below minimum order";
      } else if (units <= 0n) failure = "Output rounds to zero";
      if (failure) {
        countReason(
          b,
          "failed",
          failure,
          time,
          (p ? "Sell " : "Buy ") + t.symbol,
        );
        b.reason = failure + " · " + t.symbol;
        return;
      }
      settle(
        b,
        t,
        units,
        proceeds,
        fee,
        time,
        reason,
        b.strategy,
        frame.cadence,
        p,
      );
      b.reason = reason + " · " + t.symbol;
    };
    for (const p of b.positions) {
      const t = ordered.find((t) => t.mint === p.mint);
      if (!t) continue;
      const reason = exitSignal(p, t, r, time, signals.get(t.mint));
      if (reason) simulate(t, reason, p);
    }
    const pending = b.pending;
    b.pending = undefined;
    if (
      pending &&
      !missing &&
      !b.halted &&
      time - pending.time <= frame.cadence * 1.5
    ) {
      const t = ordered.find((t) => t.mint === pending.mint);
      const rejection = t
        ? qualify(b, t, r, time, "Control")
        : "Price missing or stale";
      if (t && !rejection) simulate(t, pending.reason);
      else
        countReason(
          b,
          "failed",
          "Queued buy · " + groupReason(rejection),
          time,
          "Buy " + (t?.symbol ?? pending.mint.slice(0, 8) + "…"),
        );
    }
    const v = equity(b, tokens);
    if (!missing) controls(b, r, time, v);
    if (missing) b.reason = "Missing position price · entries frozen";
    else {
      const rejections: { token: Token; reason: string }[] = [];
      const picks = ordered.filter((t) => {
        const reason = qualify(b, t, r, time, b.strategy, signals.get(t.mint));
        if (reason) rejections.push({ token: t, reason });
        return !reason;
      });
      if (b.strategy !== "Control") picks.sort((x, y) => y.organic - x.organic);
      if (picks.length) {
        b.pending = { mint: picks[0].mint, time, reason: b.strategy };
        b.reason = "Queued · " + picks[0].symbol;
      } else {
        const reason = skipReason(b, r, rejections);
        countReason(b, "skipped", reason, time);
        if (b.fills[0]?.time !== time) b.reason = reason;
      }
    }
    b.equity.push({ time, value: missing ? b.equity.at(-1)!.value : v });
    b.equity = b.equity.slice(-5000);
  }
}
export async function replay(
  frames: { count: number; rows: AsyncIterable<Frame> },
  initial: number,
  r: Rules,
  split: number,
  costs: number,
): Promise<Replay> {
  const skip = Math.floor((frames.count * split) / 100);
  if (frames.count - skip < 2)
    throw Error(
      "Collect at least two more complete market frames or reduce the holdout split.",
    );
  let arena: Arena | undefined;
  let seen = 0,
    last = 0;
  for await (const frame of frames.rows) {
    if (seen++ < skip) continue;
    arena ??= createArena(initial, r, frame.time);
    last = frame.time;
    advance(arena, frame, costs);
    if (arena.ticks % 25 === 0)
      await new Promise<void>((resolve) => setImmediate(resolve));
  }
  if (!arena || seen !== frames.count)
    throw Error("Archive changed while replaying. Retry with a fresh window.");
  return {
    arena,
    first: arena.started,
    last,
    count: arena.ticks,
    split,
    costs,
  };
}
