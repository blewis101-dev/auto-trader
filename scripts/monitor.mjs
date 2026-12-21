// One foreground supervisor, with independent retries for each local service.
import { spawn } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
  appendFileSync,
  statSync,
  renameSync,
} from "node:fs";
import { createServer, createConnection } from "node:net";
import { parseEnv } from "node:util";
import { fileURLToPath } from "node:url";
import { join } from "node:path";

process.chdir(fileURLToPath(new URL("../", import.meta.url)));
mkdirSync(".paper", { recursive: true });
const config = {
  ...(existsSync(".env") ? parseEnv(readFileSync(".env", "utf8")) : {}),
  ...process.env,
};
const port = Number(config.PORT || 4173);
const windows = process.platform === "win32";
const venv = join(".venv", windows ? "Scripts/python.exe" : "bin/python");
const python =
  config.ORBIT_PYTHON || (existsSync(venv) ? venv : windows ? "py" : "python3");
const children = new Map();
const timers = new Set();
const logPath = ".paper/monitor.log";
let stopping = false;
function log(line) {
  try {
    if (existsSync(logPath) && statSync(logPath).size > 2000000)
      renameSync(logPath, logPath + ".1");
    appendFileSync(logPath, new Date().toISOString() + " " + line + "\n");
  } catch {
    console.error("Monitor log unavailable");
  }
}
function retry(task, ms) {
  if (stopping) return;
  const timer = setTimeout(() => {
    timers.delete(timer);
    void task();
  }, ms);
  timers.add(timer);
}
function occupied(port) {
  return new Promise((resolve) => {
    const client = createConnection({ host: "127.0.0.1", port });
    const done = (active) => {
      client.destroy();
      resolve(active);
    };
    client.once("connect", () => done(true));
    client.once("error", () => done(false));
    client.setTimeout(2000, () => done(true));
  });
}
function supervise(name, cmd, args, bind) {
  let delay = 2000;
  const launch = async () => {
    if (stopping) return;
    if (await occupied(bind)) {
      retry(launch, 15000);
      return;
    }
    if (stopping) return;
    const started = Date.now();
    const child = spawn(cmd, args, {
      stdio: ["ignore", "pipe", "pipe"],
      windowsHide: true,
      env: { ...process.env, ORBIT_SUPERVISED: "true" },
    });
    children.set(name, child);
    log(name + " started · PID " + child.pid);
    child.stdout.on("data", (chunk) => {
      if (name === "Orbit") log(chunk.toString().trim());
    });
    child.stderr.on("data", (chunk) => {
      const text = chunk.toString();
      if (
        /running on|startup complete|model.*ready|Chronos-2-small ready/i.test(
          text,
        )
      )
        log(name + " ready");
      if (/error|exception|traceback/i.test(text))
        log(
          name +
            " reported an error. See Health or start manually for details.",
        );
    });
    child.on("error", (e) => log(name + " launch error " + e.code));
    child.once("close", (code, signal) => {
      children.delete(name);
      if (stopping) return;
      if (Date.now() - started > 120000) delay = 2000;
      log(
        name + " stopped (" + (signal ?? code) + "). Retry in " + delay + " ms",
      );
      retry(launch, delay);
      delay = Math.min(60000, delay * 2);
    });
  };
  void launch();
}
const lock = createServer((s) => s.destroy());
lock.on("error", () => {
  console.error("Orbit monitor already running or lock unavailable.");
  process.exitCode = 1;
});
lock.listen(
  windows ? "\\\\.\\pipe\\orbit-monitor-" + port : ".paper/monitor.sock",
  () => {
    writeFileSync(".paper/monitor.pid", String(process.pid));
    log("Monitor started · PID " + process.pid);
    console.log(
      "Orbit monitor · http://127.0.0.1:" + port + " · Ctrl+C to stop",
    );
    supervise(
      "Orbit",
      process.execPath,
      [
        "--env-file-if-exists=.env",
        "--import",
        "tsx",
        "server/index.ts",
        "--production",
        ...process.argv.slice(2),
      ],
      port,
    );
    if (
      !config.CHRONOS_SERVICE_URL ||
      /^http:\/\/(localhost|127\.0\.0\.1):8000\/?$/.test(
        config.CHRONOS_SERVICE_URL,
      )
    ) {
      supervise("Chronos", python, ["python/server.py"], 8000);
    }
  },
);
function shutdown() {
  if (stopping) return;
  stopping = true;
  for (const timer of timers) clearTimeout(timer);
  for (const child of children.values()) child.kill();
  lock.close();
  log("Monitor stopped");
}
process.once("SIGINT", shutdown);
process.once("SIGTERM", shutdown);
