import { existsSync } from "node:fs";
import { MongoClient, type Db } from "mongodb";
import {
  mkdir,
  readFile,
  rename,
  readdir,
  unlink,
  open,
} from "node:fs/promises";
import { gzip, gunzip } from "node:zlib";
import { promisify } from "node:util";
import { randomUUID } from "node:crypto";
import { settings, type Mode, type Book, type Frame } from "../shared/model";
import { openBook, note } from "./engine";
import { upgradeArena } from "./strategy";

export type State = { active: Mode; market: Book; sandbox: Book };
const compress = promisify(gzip),
  expand = promisify(gunzip);
const dir = ".paper",
  saved = dir + "/checkpoints";
const uri = process.env.MONGODB_URI;
const requested = Number(process.env.RESEARCH_RETENTION_DAYS);
const days =
  Number.isInteger(requested) && requested >= 1 && requested <= 365
    ? requested
    : 45;
const ttl = days * 86400000;
const dbName = process.env.MONGODB_DB || "orbit";
const storage = {
  storage: uri ? "MongoDB" : "Local",
  detail: uri ? "Connecting" : "Local archive · MongoDB not configured",
  retention: days,
  bootTime: Date.now(),
  supervised: process.env.ORBIT_SUPERVISED === "true",
};
let client: MongoClient | undefined, db: Db | undefined;
const totals: Record<
  Mode,
  { frames: number; oldestFrame?: number; lastFrame?: number }
> = { market: { frames: 0 }, sandbox: { frames: 0 } };
export const status = (mode: Mode) => ({ ...storage, ...totals[mode] });
function localCounts(mode: Mode) {
  const files = paths[mode];
  totals[mode] = {
    frames: files.length,
    oldestFrame: files.length ? parseInt(files[0]) : undefined,
    lastFrame: files.length ? parseInt(files[files.length - 1]) : undefined,
  };
}
async function mongoCounts(mode: Mode) {
  if (!db) return;
  const frames = db.collection<Frame>("frames"),
    query = { mode, time: { $gte: Date.now() - ttl } };
  const [count, first, last] = await Promise.all([
    frames.countDocuments(query),
    frames.findOne(query, { sort: { time: 1 }, projection: { time: 1 } }),
    frames.findOne(query, { sort: { time: -1 }, projection: { time: 1 } }),
  ]);
  totals[mode] = {
    frames: count,
    oldestFrame: first?.time,
    lastFrame: last?.time,
  };
}
const paths: Record<Mode, string[]> = { market: [], sandbox: [] };
async function loadLocal(path: string) {
  try {
    return JSON.parse(await readFile(path, "utf8"));
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== "ENOENT") throw e;
  }
}
async function atomic(path: string, content: Uint8Array | string) {
  const tmp = await open(path + ".tmp", "w");
  try {
    await tmp.writeFile(content);
    await tmp.sync();
  } finally {
    await tmp.close();
  }
  await rename(path + ".tmp", path);
}
const collections = ["frames", "forecasts", "decisions", "equity", "reviews"];
async function connect() {
  if (!uri) return;
  client = new MongoClient(uri, {
    serverSelectionTimeoutMS: 5000,
    connectTimeoutMS: 5000,
    timeoutMS: 15000,
  });
  await client.connect();
  db = client.db(dbName);
  for (const name of collections) {
    const col = db.collection(name);
    await col.createIndex({ expiresAt: 1 }, { expireAfterSeconds: 0 });
    await col.createIndex({ mode: 1, time: -1 });
  }
  await db.collection("fills").createIndex({ mode: 1, time: -1 });
  await db
    .collection("registry")
    .createIndex({ mode: 1, mint: 1 }, { unique: true });
  storage.detail = "Connected · " + dbName;
}
export async function restore(): Promise<State> {
  await mkdir(saved, { recursive: true });
  await connect();
  const legacy = await loadLocal(dir + "/accounts.json");
  const state: State = {
    active:
      (await loadLocal(saved + "/active.json"))?.mode ??
      legacy?.active ??
      "sandbox",
    market: openBook("market"),
    sandbox: openBook("sandbox"),
  };
  for (const mode of ["market", "sandbox"] as const) {
    const path = dir + "/" + mode;
    await mkdir(path, { recursive: true });
    paths[mode] = (await readdir(path))
      .filter((n) => /^\d+\.gz$/.test(n))
      .sort();
    const remote = await db
      ?.collection<{ _id: string; blob: string }>("accounts")
      .findOne({ _id: mode });
    const local = await loadLocal(saved + "/" + mode + ".json");
    if (local) await finishFrame(mode, local.updated);
    const b: Book = remote
      ? JSON.parse(
          (await expand(Buffer.from(remote.blob, "base64"))).toString(),
        )
      : (local ?? legacy?.[mode] ?? state[mode]);
    b.auto = false;
    b.session ??= randomUUID();
    b.rules = settings.parse(b.rules);
    if (b.arena) {
      upgradeArena(b.arena);
      for (const bot of b.arena.bots) {
        delete bot.pending;
        delete bot.shortlist;
      }
    }
    localCounts(mode);
    state[mode] = b;
    if (db && !remote) {
      // First connection only. Import local observations without replacing existing remote rows.
      const recent = paths[mode].filter(
        (name) => Number.parseInt(name) >= Date.now() - ttl,
      );
      const frames = db.collection<{ _id: string }>("frames");
      for (let i = 0; i < recent.length; i += 25) {
        const rows = await Promise.all(
          recent
            .slice(i, i + 25)
            .map(
              async (name) =>
                JSON.parse(
                  (await expand(await readFile(path + "/" + name))).toString(),
                ) as Frame,
            ),
        );
        await frames.bulkWrite(
          rows.map((row) => ({
            updateOne: {
              filter: { _id: mode + ":" + row.time },
              update: {
                $setOnInsert: { ...row, expiresAt: new Date(row.time + ttl) },
              },
              upsert: true,
            },
          })),
        );
      }
      await save(b);
      archive(b);
    }
    if (db) await mongoCounts(mode);
  }
  if (db) {
    const control = await db
      .collection<{ _id: string; mode: Mode }>("preferences")
      .findOne({ _id: "active" });
    if (control) state.active = control.mode;
  }
  return state;
}
export async function resume(state: State) {
  const b = state[state.active];
  const other = state[state.active === "market" ? "sandbox" : "market"];
  if (other.arena?.enabled) {
    other.arena.enabled = false;
    await save(other);
  }
  if (b.arena?.enabled) {
    b.arena.lastRecovery = Date.now();
    b.arena.recoveries = (b.arena.recoveries ?? 0) + 1;
    note(
      b,
      "Info",
      "Arena restored at cycle " +
        b.arena.ticks +
        " · waiting for fresh observations",
    );
  }
  await save(b);
  await choose(b.mode);
}
export async function choose(mode: Mode) {
  if (db)
    await db
      .collection<{ _id: string; mode: Mode }>("preferences")
      .updateOne({ _id: "active" }, { $set: { mode } }, { upsert: true });
  else await atomic(saved + "/active.json", JSON.stringify({ mode }));
}
// Commit the frame only when the durable account has the same timestamp.
async function finishFrame(mode: Mode, updated: number) {
  const pending = saved + "/" + mode + ".pending";
  if (!existsSync(pending)) return;
  const frame = JSON.parse(
    (await expand(await readFile(pending))).toString(),
  ) as Frame;
  if (frame.mode !== mode || frame.time !== updated) {
    await unlink(pending);
    return;
  }
  const name = updated + ".gz";
  await rename(pending, dir + "/" + mode + "/" + name);
  if (paths[mode].at(-1) !== name) paths[mode].push(name);
  localCounts(mode);
}
export async function save(b: Book, frame?: Frame) {
  const serialized = JSON.stringify(b);
  if (!db) {
    if (frame)
      await atomic(
        saved + "/" + b.mode + ".pending",
        await compress(JSON.stringify(frame)),
      );
    await atomic(saved + "/" + b.mode + ".json", serialized);
    if (frame) await finishFrame(b.mode, b.updated);
    return;
  }
  const blob = (await compress(serialized)).toString("base64");
  if (blob.length > 14000000)
    throw Error("Checkpoint size limit. Pause and archive the run.");
  await db
    .collection<{ _id: string; blob: string; time: number }>("accounts")
    .replaceOne({ _id: b.mode }, { time: Date.now(), blob }, { upsert: true });
}
let queue = Promise.resolve();
const stamp: Record<Mode, number> = { market: 0, sandbox: 0 };
export function archive(b: Book, frame?: Frame) {
  // The snapshot is immutable once published. Idempotent writes allow retrying a failed export.
  queue = queue
    .then(async () => {
      const mode = b.mode,
        until = Date.now(),
        since = stamp[mode];
      if (db) {
        const put = async (
          name: string,
          rows: { id: string; time: number; data: object }[],
        ) => {
          if (!rows.length) return;
          await db!.collection<{ _id: string }>(name).bulkWrite(
            rows.map(({ id, time, data }) => ({
              replaceOne: {
                filter: { _id: mode + ":" + id },
                replacement: {
                  ...data,
                  mode,
                  time,
                  ...(name === "fills" || name === "registry"
                    ? {}
                    : { expiresAt: new Date(time + ttl) }),
                },
                upsert: true,
              },
            })),
            { ordered: false },
          );
        };
        const ledgers = [
          { label: "Desk", book: b },
          ...(b.arena?.bots.map((book) => ({ label: book.strategy, book })) ??
            []),
        ];
        await put(
          "fills",
          ledgers.flatMap(({ label, book }) =>
            book.fills
              .filter((f) => f.time >= since)
              .map((f) => ({
                id: [b.session, label, f.time, f.mint, f.side].join(":"),
                time: f.time,
                data: { ...f, portfolio: label, session: b.session },
              })),
          ),
        );
        if (frame) {
          await put("frames", [
            { id: String(frame.time), time: frame.time, data: frame },
          ]);
          await put(
            "registry",
            frame.tokens
              .filter((t) => b.registry?.[t.mint])
              .map((t) => ({
                id: t.mint,
                time: frame.time,
                data: b.registry![t.mint],
              })),
          );
        }
        await put(
          "equity",
          ledgers.flatMap(({ label, book }) =>
            book.equity
              .filter((e) => e.time >= since)
              .map((e) => ({
                id: label + ":" + e.time,
                time: e.time,
                data: { ...e, portfolio: label, session: b.session },
              })),
          ),
        );
        await put(
          "forecasts",
          b.forecasts
            .filter(
              (f) =>
                (f.generated ?? f.time) >= since ||
                (frame && f.time >= frame.time - 61 * frame.cadence),
            )
            .map((f) => ({ id: f.mint + ":" + f.time, time: f.time, data: f })),
        );
        await put(
          "decisions",
          (b.log ?? [])
            .filter((d) => d.time >= since)
            .map((d) => ({
              id: [d.time, d.mint, d.kind, d.reason].join(":"),
              time: d.time,
              data: d,
            })),
        );
        await put(
          "reviews",
          (b.reports ?? [])
            .filter((d) => d.time >= since)
            .map((d) => ({ id: String(d.time), time: d.time, data: d })),
        );
        if (frame) await mongoCounts(mode);
        storage.detail = "Connected · " + dbName;
      } else if (frame) {
        while (Number.parseInt(paths[mode][0]) < until - ttl) {
          const old = paths[mode][0];
          await unlink(dir + "/" + mode + "/" + old);
          paths[mode].shift();
        }
        localCounts(mode);
      }
      stamp[mode] = Math.max(since, b.updated);
    })
    .catch(() => {
      storage.detail = "Archive write failed · checkpoint preserved";
    });
}
// Snapshot the upper timestamp, then stream in chronological batches.
// One month of decoded mainnet objects can exceed the Node heap.
export async function readFrames(mode: Mode, limit: number) {
  await queue;
  const cutoff = Date.now() - ttl;
  if (db) {
    const collection = db.collection<Frame>("frames");
    const last = await collection.findOne(
      { mode, time: { $gte: cutoff } },
      { sort: { time: -1 }, projection: { time: 1 } },
    );
    const filter = { mode, time: { $gte: cutoff, $lte: last?.time ?? 0 } };
    const total = await collection.countDocuments(filter);
    const count = Math.min(total, limit);
    const rows = collection
      .find(filter, { projection: { _id: 0 } })
      .sort({ time: 1 })
      .skip(total - count)
      .batchSize(40);
    return { count, rows };
  }
  const files = paths[mode]
    .filter((name) => parseInt(name) >= cutoff)
    .slice(-limit);
  async function* localRows() {
    for (let i = 0; i < files.length; i += 16) {
      const page = await Promise.all(
        files.slice(i, i + 16).map(async (name) => {
          const compressed = await readFile(dir + "/" + mode + "/" + name);
          return JSON.parse((await expand(compressed)).toString()) as Frame;
        }),
      );
      yield* page;
    }
  }
  return { count: files.length, rows: localRows() };
}
