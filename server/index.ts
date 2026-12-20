import { createServer, type IncomingMessage } from "node:http";
import {
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  writeFileSync,
} from "node:fs";
import sirv from "sirv";
import { command, type Book, type Mode, type Snapshot } from "../shared/model";
import { fill, interval, openBook, record, tick, observe } from "./engine";
import { forecast, review } from "./analysis";
import { watch } from "./market";

const port = Number(process.env.PORT || 4173);
const file = ".paper/accounts.json";
mkdirSync(".paper", { recursive: true });
type State = { active: Mode; sandbox: Book; market: Book };
let state: State = existsSync(file)
  ? JSON.parse(readFileSync(file, "utf8"))
  : {
      active: "sandbox",
      sandbox: openBook("sandbox"),
      market: openBook("market"),
    };
for (const b of [state.market, state.sandbox]) b.auto = false;
if (process.argv.includes("--mainnet")) state.active = "market";
const current = () => state[state.active];
let busy = false,
  forecasting: string | undefined,
  reviewing = false,
  lastReview = 0;
const clients = new Set<(s: string) => void>();
function snapshot(): Snapshot {
  return {
    book: current(),
    forecasting,
    agentReady: !!process.env.OPENAI_API_KEY,
    busy,
  };
}
function publish() {
  const message = JSON.stringify(snapshot());
  clients.forEach((send) => send(message));
}
function commit(next: State) {
  writeFileSync(file + ".tmp", JSON.stringify(next));
  renameSync(file + ".tmp", file);
  state = next;
  publish();
}
function update(b: Book) {
  commit({ ...state, [b.mode]: b });
}
async function predict(b: Book, mint?: string) {
  if (forecasting) {
    if (mint) throw Error("Another forecast is running. Retry shortly.");
    return;
  }
  forecasting = mint ?? "auto";
  if (mint) publish();
  try {
    const f = await forecast(b, mint).catch((e) => {
      if (mint) throw e;
      return null;
    });
    const latest = state[b.mode];
    if (!f) {
      if (latest.updated === b.updated)
        update({
          ...latest,
          model: f === null ? "Chronos offline" : "Waiting for 15 samples",
        });
      return;
    }
    const history = latest.history[f.mint] ?? [];
    if (!observe(f, history)) {
      if (mint) throw Error("Market history changed. Select the token again.");
      return;
    }
    const forecasts = [
      f,
      ...latest.forecasts.filter((o) => o.time !== f.time || o.mint !== f.mint),
    ].slice(0, 1000);
    // Bound the input arrays included in each live dashboard snapshot.
    if (forecasts[32]?.inputs)
      forecasts[32] = { ...forecasts[32], inputs: undefined };
    update({
      ...latest,
      model: "Chronos-2 online",
      forecasts,
    });
    return f;
  } finally {
    forecasting = undefined;
    if (mint) publish();
  }
}
let due = 0;
async function refresh() {
  if (busy || Date.now() < due) return;
  busy = true;
  const initialReports = current().forecasts;
  const b = structuredClone(current());
  publish();
  due = Date.now() + interval(b.mode);
  try {
    try {
      await tick(b);
    } catch (e) {
      update({
        ...current(),
        message:
          e instanceof Error &&
          /^(Jupiter HTTP|Missing SOL|No priced assets)/.test(e.message)
            ? e.message
            : "Market data unavailable. Orders paused until refresh.",
      });
      return;
    }
    b.model = current().model;
    // Inference may finish during discovery. Preserve resolved outcomes from this tick.
    const reports = current().forecasts;
    if (reports !== initialReports) {
      b.forecasts = structuredClone(reports);
      for (const f of b.forecasts)
        if (f.actual === undefined) observe(f, b.history[f.mint] ?? []);
    }
    b.review = current().review;
    update(b);
    void predict(b).catch(console.error);
  } finally {
    busy = false;
    publish();
  }
}
async function act(req: IncomingMessage) {
  let raw = "";
  for await (const chunk of req) {
    raw += chunk;
    if (raw.length > 4096) throw Error("Request too large");
  }
  const payload = JSON.parse(raw);
  if (payload.account !== state.active)
    throw Error("Account changed. Refresh first.");
  const c = command.parse(payload);
  if (c.type === "forecast") return predict(current(), c.mint);
  if (c.type === "review") {
    if (reviewing || Date.now() - lastReview < 30000)
      throw Error("Wait 30 seconds between reviews");
    reviewing = true;
    lastReview = Date.now();
    const b = current();
    try {
      const result = await review(b, c.mint).catch(() => {
        throw Error("DeepAgent unavailable. Check model configuration.");
      });
      if (state[b.mode].updated >= b.updated)
        update({ ...state[b.mode], review: result });
    } finally {
      reviewing = false;
    }
    return;
  }
  if (busy) throw Error("Refreshing market. Please retry shortly.");
  busy = true;
  try {
    const b = structuredClone(current());
    switch (c.type) {
      case "select":
        b.auto = false;
        commit({ ...state, [b.mode]: b, active: c.mode });
        due = 0;
        return;
      case "watch":
        await watch(b, c.mint);
        break;
      case "unwatch":
        b.watched = b.watched?.filter((m) => m !== c.mint);
        break;
      case "reset":
        update(openBook(b.mode, c.sol));
        due = 0;
        return;
      case "rules":
        b.rules = c.rules;
        break;
      case "auto":
        b.auto = c.enabled;
        break;
      default:
        await fill(b, c.mint, c.type === "buy", "Manual");
        record(b);
    }
    b.review = current().review;
    b.forecasts = current().forecasts;
    b.model = current().model;
    update(b);
  } finally {
    busy = false;
    publish();
  }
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
server.listen(port, "127.0.0.1", () => {
  console.log("Orbit • http://127.0.0.1:" + port);
  setInterval(() => void refresh().catch(console.error), 500);
});
