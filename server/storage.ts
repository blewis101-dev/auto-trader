import { MongoClient, type Db } from "mongodb";
import {
  mkdir,
  readFile,
  writeFile,
  rename,
  readdir,
  unlink,
} from "node:fs/promises";
import { gzip, gunzip } from "node:zlib";
import { promisify } from "node:util";
import { randomUUID } from "node:crypto";
import { settings, type Mode, type Book, type Frame } from "../shared/model";
import { openBook } from "./engine";

export type State = { active: Mode; market: Book; sandbox: Book };
const compress = promisify(gzip),
  expand = promisify(gunzip);
const dir = ".paper",
  saved = dir + "/checkpoints";
const uri = process.env.MONGODB_URI;
const days = Math.max(
  1,
  Math.min(365, Number(process.env.RESEARCH_RETENTION_DAYS) || 30),
);
const ttl = days * 86400000;
const dbName = process.env.MONGODB_DB || "orbit";
const storage = {
  storage: uri ? "MongoDB" : "Local",
  detail: uri ? "Connecting" : "Local archive · MongoDB not configured",
  retention: days,
  frames: 0,
};
let client: MongoClient | undefined, db: Db | undefined;
export const status = () => ({ ...storage });
const paths: Record<Mode, string[]> = { market: [], sandbox: [] };
async function loadLocal(path: string) {
  try {
    return JSON.parse(await readFile(path, "utf8"));
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== "ENOENT") throw e;
  }
}
async function atomic(path: string, content: Uint8Array | string) {
  await writeFile(path + ".tmp", content);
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
    const b: Book = remote
      ? JSON.parse(
          (await expand(Buffer.from(remote.blob, "base64"))).toString(),
        )
      : (local ?? legacy?.[mode] ?? state[mode]);
    b.auto = false;
    b.session ??= randomUUID();
    b.rules = settings.parse(b.rules);
    if (b.arena) b.arena.enabled = false;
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
  }
  if (db) {
    const control = await db
      .collection<{ _id: string; mode: Mode }>("preferences")
      .findOne({ _id: "active" });
    if (control) state.active = control.mode;
  }
  return state;
}
export async function choose(mode: Mode) {
  if (db)
    await db
      .collection<{ _id: string; mode: Mode }>("preferences")
      .updateOne({ _id: "active" }, { $set: { mode } }, { upsert: true });
  else await atomic(saved + "/active.json", JSON.stringify({ mode }));
}
export async function save(b: Book) {
  const serialized = JSON.stringify(b);
  if (!db) return atomic(saved + "/" + b.mode + ".json", serialized);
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
        if (frame)
          storage.frames = await db
            .collection("frames")
            .countDocuments({ mode });
        storage.detail = "Connected · " + dbName;
      } else if (frame) {
        const name = frame.time + ".gz";
        await atomic(
          dir + "/" + mode + "/" + name,
          await compress(JSON.stringify(frame)),
        );
        paths[mode].push(name);
        while (
          paths[mode].length > 5000 ||
          Number.parseInt(paths[mode][0]) < until - ttl
        ) {
          const old = paths[mode][0];
          await unlink(dir + "/" + mode + "/" + old);
          paths[mode].shift();
        }
        storage.frames = paths[mode].length;
      }
      stamp[mode] = Math.max(since, b.updated);
    })
    .catch(() => {
      storage.detail = "Archive write failed · checkpoint preserved";
    });
}
export async function readFrames(mode: Mode, limit: number) {
  await queue;
  if (db)
    return (
      await db
        .collection<Frame>("frames")
        .find(
          { mode, time: { $gte: Date.now() - ttl } },
          { projection: { _id: 0 } },
        )
        .sort({ time: -1 })
        .limit(limit)
        .toArray()
    ).reverse();
  const names = paths[mode]
    .filter((n) => Number.parseInt(n) >= Date.now() - ttl)
    .slice(-limit);
  const rows: Frame[] = [];
  for (let i = 0; i < names.length; i += 12)
    rows.push(
      ...(await Promise.all(
        names
          .slice(i, i + 12)
          .map(
            async (n) =>
              JSON.parse(
                (
                  await expand(await readFile(dir + "/" + mode + "/" + n))
                ).toString(),
              ) as Frame,
          ),
      )),
    );
  return rows;
}
