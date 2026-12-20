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
import { fill, interval, openBook, record, tick } from "./engine";
import { forecast, review } from "./analysis";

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
const current = () => state[state.active];
let busy = false,
  forecasting = false,
  reviewing = false,
  lastReview = 0;
const clients = new Set<(s: string) => void>();
function snapshot(): Snapshot {
  return {
    book: current(),
    marketReady: !!process.env.JUPITER_API_KEY,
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
async function predict(b: Book) {
  if (forecasting) return;
  forecasting = true;
  try {
    const f = await forecast(b).catch(() => null);
    const latest = state[b.mode];
    if (latest.updated !== b.updated) return;
    update({
      ...latest,
      model: f
        ? "Chronos-2 online"
        : f === null
          ? "Chronos offline"
          : "Waiting for 15 samples",
      forecasts: f ? [f, ...latest.forecasts].slice(0, 1000) : latest.forecasts,
    });
  } finally {
    forecasting = false;
  }
}
let due = 0;
async function refresh() {
  if (busy || Date.now() < due) return;
  busy = true;
  const b = structuredClone(current());
  due = Date.now() + interval(b.mode);
  try {
    try {
      await tick(b);
    } catch (e) {
      update({
        ...current(),
        message:
          e instanceof Error && /^(Jupiter HTTP|Set JUPITER)/.test(e.message)
            ? e.message
            : "Market data unavailable. Orders paused until refresh.",
      });
      return;
    }
    b.model = current().model;
    // Inference may finish during discovery. Preserve resolved outcomes from this tick.
    const late = current().forecasts[0];
    if (late && late.time > (b.forecasts[0]?.time ?? 0))
      b.forecasts.unshift(late);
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
        if (c.mode === "market" && !process.env.JUPITER_API_KEY)
          throw Error("Set JUPITER_API_KEY first");
        b.auto = false;
        commit({ ...state, [b.mode]: b, active: c.mode });
        due = 0;
        return;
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
    await act(req);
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
