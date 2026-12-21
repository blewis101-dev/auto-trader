import { createServer, type IncomingMessage } from "node:http";
import sirv from "sirv";
import { artwork, subscriptions } from "./enrichment";
import { historyRetryAt } from "./candles";
import { canReview, panel, reviewWindow, router, watchRouter } from "./agents";
import {
  command,
  type Book,
  type Mode,
  type Snapshot,
  type Frame,
  type Forecast,
} from "../shared/model";
import {
  absorb,
  automate,
  exits,
  fill,
  interval,
  note,
  observe,
  openBook,
  record,
} from "./engine";
import { watch, marks, networkFee, discover, sandbox } from "./market";
import { batchSize, forecastBatch, review } from "./analysis";
import {
  forecastPlan,
  historyTargets,
  minSamples,
  prepareHistory,
  pricesFor,
} from "./coverage";
import { createArena, replay } from "./strategy";
import { performanceOf } from "../shared/research";
import {
  archive,
  choose,
  readFrames,
  restore,
  resume,
  save,
  status,
} from "./storage";
const port = Number(process.env.PORT || 4173);
const state = await restore().catch(() => {
  console.error(
    "Cannot load Orbit storage. Check connection, permissions and database settings.",
  );
  process.exit(1);
});
if (process.argv.includes("--mainnet")) state.active = "market";
const current = () => state[state.active];
const clients = new Set<(s: string) => void>();
const active = new Set<string>(),
  latencies: Record<string, number> = {},
  failures: Record<string, number> = {},
  updated: Record<string, number> = {};
let forecasting: string | undefined,
  reviewing = false,
  lastReview = 0,
  stopped = 0,
  waiting = 0;
let due = 0,
  markDue = 0,
  priorityDue = 0,
  feesDue = 0,
  fee = 0;
let io = Promise.resolve();
let previous: Record<string, string> = {};
let work: Pick<Snapshot["chronos"], "phase" | "active" | "missed"> = {
  phase: "idle",
  active: [],
  missed: 0,
};
let pendingScan = false;
let panelController: AbortController | undefined;
function snapshot(): Snapshot {
  const b = current();
  const { ready, warming, covered } = forecastPlan(b);
  const { registry, arena, ...visible } = b;
  const summary = arena && {
    ...arena,
    bots: arena.bots.map((bot) => ({
      ...bot,
      metrics: performanceOf(bot),
      equity: bot.equity.slice(-500),
      fills: bot.fills.slice(0, 500),
    })),
  };
  return {
    book: {
      ...visible,
      arena: summary,
      equity: b.equity.slice(-1000),
      history: Object.fromEntries(
        Object.entries(b.history).map(([key, values]) => [
          key,
          values.map(({ time, value }) => ({ time, value })),
        ]),
      ),
    },
    forecasting,
    chronos: {
      ...work,
      historyRetryAt: b.mode === "market" ? historyRetryAt : 0,
      ready: ready.map((t) => t.mint),
      warming: warming.map((t) => t.mint),
      covered: covered.map((t) => t.mint),
    },
    agentReady: canReview(),
    router: { ...router(), busy: !!panelController },
    busy: waiting > 0,
    health: {
      ...status(b.mode),
      latencies,
      updated,
      failures,
      active: [...active],
      batchSize,
      queue: waiting,
    },
  };
}
function publish() {
  if (!clients.size) return;
  const { book, ...meta } = snapshot();
  const next: Record<string, string> = {},
    patch: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(book)) {
    next[k] = JSON.stringify(v);
    if (next[k] !== previous[k]) patch[k] = v;
  }
  const removed = Object.keys(previous).filter(
    (k) => !Object.hasOwn(next, k) || next[k] === undefined,
  );
  previous = next;
  const data = JSON.stringify({ ...meta, patch, removed });
  clients.forEach((send) => send(data));
}
async function timed<T>(key: string, action: () => Promise<T>) {
  const start = Date.now();
  active.add(key);
  try {
    const result = await action();
    updated[key] = Date.now();
    return result;
  } catch (e) {
    failures[key] = (failures[key] ?? 0) + 1;
    throw e;
  } finally {
    active.delete(key);
    latencies[key] = Date.now() - start;
    publish();
  }
}
// Only book writes are serialized. External discovery, inference and analysis run outside this queue.
function edit(
  origin: Book,
  action: (b: Book) => Promise<void | Frame> | void | Frame,
) {
  waiting++;
  const task = io
    .then(async () => {
      if (origin.session !== current().session || origin.mode !== state.active)
        throw Error("Account changed. Retry.");
      const epoch = stopped;
      const b = structuredClone(current());
      const frame = await action(b);
      if (epoch !== stopped)
        throw Error("Action cancelled by pause or account switch");
      try {
        await save(b, frame || undefined);
      } catch {
        current().auto = false;
        if (current().arena) current().arena!.enabled = false;
        current().message = "Checkpoint failure · automation paused";
        stopped++;
        throw Error("Storage unavailable. Automation paused.");
      }
      if (epoch !== stopped) {
        if (!current().auto) b.auto = false;
        if (b.arena && !current().arena?.enabled) b.arena.enabled = false;
      }
      state[b.mode] = b;
      archive(b, frame || undefined);
    })
    .finally(() => {
      waiting--;
      publish();
    });
  io = task.catch(() => {});
  return task;
}
async function predict(origin: Book, mint?: string) {
  if (forecasting) {
    if (mint) throw Error("Inference in progress");
    pendingScan = true;
    return;
  }
  const manual = mint ? origin.tokens.find((t) => t.mint === mint) : undefined;
  if (mint && !manual) throw Error("Select a current mint");
  forecasting = mint ?? "auto";
  work = { phase: "idle", active: [], missed: 0 };
  const fresh = () =>
    current().session === origin.session &&
    current().mode === origin.mode &&
    current().updated === origin.updated &&
    Date.now() - origin.updated < interval(origin.mode) * 0.85;
  try {
    // Run local inputs first. A slow or unavailable candle provider must
    // never prevent inference on a complete series.
    let checked = false;
    for (
      let pass = 0;
      pass < (manual || origin.mode === "sandbox" ? 1 : 4);
      pass++
    ) {
      if (!manual && !fresh()) break;
      let pool = manual
        ? [manual]
        : forecastPlan(current()).ready.slice(0, batchSize);
      if (
        !checked &&
        (!pool.length ||
          (manual &&
            origin.history[manual.mint]?.length &&
            origin.mode === "market" &&
            pricesFor(origin, manual.mint).length < minSamples))
      ) {
        checked = true;
        const targets = manual ? [manual] : historyTargets(origin);
        if (!targets.length) break;
        for (const t of targets) {
          if (Date.now() < historyRetryAt || (!manual && !fresh())) break;
          work = { phase: "history", active: [t.mint], missed: work.missed };
          publish();
          await prepareHistory(origin, t);
          if (pricesFor(origin, t.mint).length < minSamples) work.missed++;
        }
        if (manual && Date.now() < historyRetryAt)
          throw Error("Pool history rate limited. Live samples will continue.");
        if (manual && work.missed)
          throw Error(
            "No continuous pool history. Pin this token until 15 live samples arrive.",
          );
        if (!manual && !fresh()) break;
        pool = manual
          ? [manual]
          : forecastPlan(current()).ready.slice(0, batchSize);
      }
      if (!pool.length) break;
      work = { ...work, phase: "model", active: pool.map((t) => t.mint) };
      publish();
      const result = await timed("Chronos", () =>
        forecastBatch(origin, pool, !!manual),
      );
      let report: Forecast | undefined;
      await edit(origin, (b) => {
        b.lastBatch = result.forecasts.map((f) => f.symbol);
        b.cpuMs = result.cpuMs;
        b.inferenceMs = result.inferenceMs;
        for (const f of result.forecasts) {
          const history = b.history[f.mint] ?? [];
          if (history.at(-1)?.time !== f.time || !observe(f, history)) continue;
          b.forecasts = [
            f,
            ...b.forecasts.filter(
              (o) => o.time !== f.time || o.mint !== f.mint,
            ),
          ].slice(0, 1000);
          report = f;
        }
        for (const f of b.forecasts.slice(32)) delete f.inputs;
        b.queued = forecastPlan(b).ready.length;
        b.model = "Chronos-2 online";
      });
      if (manual) {
        if (!report) throw Error("Window changed. Retry.");
        return report;
      }
      if (!report) break;
    }
  } catch (e) {
    if (mint) throw e;
    await edit(origin, (b) => {
      b.model = "Chronos unavailable";
      note(b, "Error", "Batch failed · check model service");
    });
  } finally {
    forecasting = undefined;
    work = { ...work, phase: "idle", active: [] };
    publish();
    if (pendingScan) {
      pendingScan = false;
      void predict(current()).catch(() => {});
    }
  }
}
async function runPanel(origin: Book, frame: Frame) {
  const bot = origin.arena?.bots.find((b) => b.strategy === "AI-assisted");
  if (
    panelController ||
    !router().configured ||
    !origin.arena?.enabled ||
    !bot?.shortlist?.length ||
    bot.pending?.time !== frame.time ||
    frame.ai?.status !== "Ready"
  )
    return;
  const controller = (panelController = new AbortController());
  publish();
  try {
    const result = await timed("AI review", () =>
      panel(
        origin,
        frame,
        bot.shortlist!,
        AbortSignal.any([controller.signal, AbortSignal.timeout(40000)]),
      ),
    );
    if (controller.signal.aborted) return;
    await edit(origin, (b) => {
      const a = b.arena;
      if (
        controller.signal.aborted ||
        !a?.enabled ||
        a.started !== origin.arena?.started ||
        a.requested !== frame.time
      )
        return;
      a.calls = (a.calls ?? 0) + result.calls;
      a.advisory = result;
      b.reports = [
        {
          kind: "Arena review",
          time: result.completed,
          text: result.notes.join("\n"),
        },
        ...(b.reports ?? []),
      ].slice(0, 50);
    });
  } finally {
    controller.abort();
    panelController = undefined;
    publish();
  }
}
async function scan(origin: Book) {
  const remote = structuredClone(origin);
  const latest =
    origin.mode === "market"
      ? await discover(remote)
      : sandbox(origin.tick + 1);
  const now = Date.now();
  let reviewedFrame: Frame | undefined;
  await edit(origin, async (b) => {
    b.slot = remote.slot;
    b.warnings = remote.warnings;
    b.priorityFee = fee;
    const extra = b.tokens.filter(
      (t) =>
        b.watched?.includes(t.mint) &&
        !origin.watched?.includes(t.mint) &&
        !latest.some((o) => o.mint === t.mint),
    );
    if (b.mode === "market") artwork(latest, b);
    const frame = absorb(
      b,
      [...latest, ...extra],
      now,
      reviewWindow(b, now, !!panelController),
    );
    if (b.arena?.requested === now) reviewedFrame = frame;
    const plan = forecastPlan(b);
    b.queued = plan.ready.length;
    if (!b.queued)
      b.model = plan.warming.length
        ? "Waiting for 15 samples"
        : plan.covered.length
          ? "Chronos-2 online"
          : "No eligible series";
    const epoch = stopped;
    await automate(b, frame, fee, () => epoch !== stopped);
    record(b);
    return frame;
  });
  if (state.active === origin.mode) void predict(current()).catch(() => {});
  if (reviewedFrame && current().updated === now)
    void runPanel(current(), reviewedFrame).catch(() => {});
  subscriptions(current(), () => {
    markDue = Math.min(
      markDue,
      Math.max(Date.now(), (updated.Positions ?? 0) + 2300),
    );
  });
}
async function monitor(origin: Book, priority: boolean) {
  const ids = priority
    ? origin.tokens
        .filter(
          (t) => t.stage === "Breakout" || origin.watched?.includes(t.mint),
        )
        .map((t) => t.mint)
        .slice(0, 12)
    : origin.positions.map((p) => p.mint);
  if (!ids.length) return;
  const prices = await marks(ids);
  await edit(origin, async (b) => {
    for (const t of b.tokens) {
      if (!ids.includes(t.mint)) continue;
      const price = prices.get(t.mint);
      if (price && price.seen >= t.seen) Object.assign(t, price);
      else if (!price && !priority) t.seen = 0;
    }
    if (!priority && b.auto) {
      const epoch = stopped;
      await exits(b, fee, () => stopped !== epoch);
      record(b);
    }
  });
}
async function agent(origin: Book, mint: string, kind?: string) {
  if (reviewing || Date.now() - lastReview < 30000)
    throw Error("Wait 30 seconds between reviews");
  if (!canReview()) throw Error("Configure the model key first.");
  reviewing = true;
  lastReview = Date.now();
  try {
    const result = await timed("DeepAgent", () =>
      review(origin, mint, kind),
    ).catch(() => {
      throw Error("Agent unavailable. Check configuration.");
    });
    await edit(origin, (b) => {
      if (!kind) b.review = result;
      b.reports = [
        { time: result.time, kind: kind ?? "Opportunity", text: result.text },
        ...(b.reports ?? []),
      ].slice(0, 50);
    });
  } finally {
    reviewing = false;
  }
}
let dailyAttempt = 0;
function schedule() {
  const b = current(),
    now = Date.now();
  if (now >= due && !active.has("Discovery")) {
    due = now + interval(b.mode);
    void timed("Discovery", () => scan(b)).catch(() =>
      edit(b, (book) => {
        book.message = "Market refresh failed · skipping entries";
        note(book, "Error", book.message);
      }).catch(() => {}),
    );
  }
  if (b.mode === "market") {
    if (now >= markDue && b.positions.length && !active.has("Positions")) {
      markDue = now + 5000;
      void timed("Positions", () => monitor(b, false)).catch(() => {});
    }
    if (
      now >= priorityDue &&
      !active.has("Watchlist") &&
      (b.watched?.length || b.tokens.some((t) => t.stage === "Breakout"))
    ) {
      priorityDue = now + 15000;
      void timed("Watchlist", () => monitor(b, true)).catch(() => {});
    }
    if (now >= feesDue) {
      feesDue = now + 60000;
      void timed("Fees", networkFee)
        .then((v) => {
          fee = v;
        })
        .catch(() => {
          fee = 0;
        });
    }
  }
  if (
    process.env.DAILY_AGENT_REVIEW === "true" &&
    canReview() &&
    now - dailyAttempt > 3600000 &&
    !b.reports?.some((r) => r.kind === "Daily" && now - r.time < 86400000)
  ) {
    dailyAttempt = now;
    void agent(b, "", "Daily").catch(() => {});
  }
}
async function act(req: IncomingMessage) {
  let raw = "";
  for await (const chunk of req) {
    raw += chunk;
    if (raw.length > 4096) throw Error("Request too large");
  }
  const body = JSON.parse(raw);
  if (body.account !== state.active) throw Error("Account changed. Retry.");
  const c = command.parse(body),
    origin = current();
  if (
    c.type === "pause" ||
    c.type === "restartArena" ||
    c.type === "reset" ||
    c.type === "select" ||
    (c.type === "arena" && !c.enabled)
  )
    panelController?.abort();
  if (c.type === "forecast") return predict(origin, c.mint);
  if (c.type === "report") return agent(origin, "", c.kind);
  if (c.type === "review") return agent(origin, c.mint);
  if (c.type === "replay") {
    if (active.has("Replay")) throw Error("A replay is already running");
    return timed("Replay", async () => {
      const frames = await readFrames(origin.mode, c.limit);
      const result = await replay(
        frames,
        origin.initial,
        origin.rules,
        c.split,
        c.costs,
      );
      return {
        ...result,
        arena: {
          ...result.arena,
          bots: result.arena.bots.map((b) => ({
            ...b,
            metrics: performanceOf(b),
            equity: b.equity.slice(-500),
          })),
        },
      };
    });
  }
  if (
    c.type === "pause" ||
    ((c.type === "auto" || c.type === "arena") && !c.enabled)
  ) {
    stopped++;
    if (c.type !== "arena") origin.auto = false;
    if (c.type !== "auto" && origin.arena) origin.arena.enabled = false;
    publish();
  }
  if (c.type === "select") {
    stopped++;
    await edit(origin, (b) => {
      b.auto = false;
      if (b.arena) b.arena.enabled = false;
    });
    await choose(c.mode);
    state.active = c.mode;
    subscriptions(current(), () => {});
    fee = 0;
    due = 0;
    feesDue = 0;
    previous = {};
    const reset = JSON.stringify(snapshot());
    clients.forEach((send) => send(reset));
    return;
  }
  const epoch = stopped;
  await edit(origin, async (b) => {
    switch (c.type) {
      case "pause":
        b.auto = false;
        if (b.arena) {
          b.arena.enabled = false;
          for (const bot of b.arena.bots) {
            delete bot.pending;
            delete bot.shortlist;
          }
        }
        note(b, "Info", "All paper automation paused");
        break;
      case "arena":
      case "restartArena":
        if (!b.arena || c.type === "restartArena")
          b.arena = createArena(b.initial, b.rules);
        b.arena.enabled = c.type === "arena" && c.enabled && epoch === stopped;
        if (!b.arena.enabled)
          for (const bot of b.arena.bots) {
            delete bot.pending;
            delete bot.shortlist;
          }
        break;
      case "watch":
        await watch(b, c.mint);
        break;
      case "unwatch":
        b.watched = b.watched?.filter((m) => m !== c.mint);
        break;
      case "reset":
        Object.keys(b).forEach((k) => Reflect.deleteProperty(b, k));
        Object.assign(b, openBook(b.mode ?? origin.mode, c.sol));
        due = 0;
        break;
      case "rules":
        b.rules = c.rules;
        note(b, "Info", "Rules updated");
        break;
      case "auto":
        b.auto = c.enabled && epoch === stopped;
        note(b, "Info", b.auto ? "Automation started" : "Automation paused");
        break;
      default:
        await fill(
          b,
          c.mint,
          c.type === "buy",
          "Manual",
          b.mode === "market" ? fee : 0,
          () => epoch !== stopped,
        );
        record(b);
    }
  });
}
const assets = process.argv.includes("--production")
  ? sirv("dist", { single: true })
  : (
      await (
        await import("vite")
      ).createServer({ server: { middlewareMode: true }, appType: "spa" })
    ).middlewares;
const server = createServer(async (req, res) => {
  const host = req.headers.host;
  if (host !== "127.0.0.1:" + port && host !== "localhost:" + port) {
    res.writeHead(403).end();
    return;
  }
  if (!req.url?.startsWith("/api/")) {
    assets(req, res);
    return;
  }
  res.setHeader("Cache-Control", "no-store");
  if (req.url === "/api/events" && req.method === "GET") {
    res.writeHead(200, { "Content-Type": "text/event-stream" });
    const send = (s: string) => {
      res.write("data: " + s + "\n\n");
    };
    clients.add(send);
    previous = {};
    send(JSON.stringify(snapshot()));
    const heartbeat = setInterval(() => res.write(": keepalive\n\n"), 15000);
    res.on("close", () => {
      clearInterval(heartbeat);
      clients.delete(send);
    });
    return;
  }
  if (
    req.method !== "POST" ||
    req.url !== "/api/action" ||
    req.headers.origin !== "http://" + host ||
    req.headers["content-type"] !== "application/json"
  ) {
    res.writeHead(403).end();
    return;
  }
  try {
    const report = await act(req);
    if (report) {
      res
        .writeHead(200, { "Content-Type": "application/json" })
        .end(JSON.stringify(report));
      return;
    }
    res.writeHead(204).end();
  } catch (e) {
    res
      .writeHead(400)
      .end(
        e instanceof Error && e.constructor === Error
          ? e.message
          : "Request or quote failed. Check inputs and connection.",
      );
  }
});
server.listen(port, "127.0.0.1", async () => {
  try {
    await resume(state);
  } catch {
    console.error(
      "Could not persist startup recovery. Check disk space and storage.",
    );
    process.exit(1);
  }
  console.log("Orbit • http://127.0.0.1:" + port);
  watchRouter(() => {
    panelController?.abort();
    publish();
  });
  const timer = setInterval(schedule, 500);
  const shutdown = async () => {
    clearInterval(timer);
    stopped++;
    server.close();
    await io;
    process.exit(0);
  };
  process.once("SIGTERM", shutdown);
  process.once("SIGINT", shutdown);
});
