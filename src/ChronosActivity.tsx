import { createMemo, createSignal, For, Show } from "solid-js";
import { Activity, ChevronDown } from "lucide-solid";
import type { Forecast, Snapshot } from "../shared/model";
import { Help } from "./help";
import { clock, price, delta, tone } from "./visuals";
import "./activity.css";

export function ChronosActivity(props: {
  state: Snapshot;
  online: boolean;
  now: number;
  openChart: (f: Forecast) => void;
  performance: () => void;
}) {
  const [expanded, toggle] = createSignal(false);
  const book = () => props.state.book,
    job = () => props.state.chronos;
  const stale = () =>
    !book().updated ||
    props.now - book().updated > (book().mode === "market" ? 90000 : 7500);
  const token = (id: string) =>
    book().tokens.find((t) => t.mint === id)?.symbol ?? id.slice(0, 7);
  const active = () =>
    job()
      .active.map((id) => token(id) + " · " + id.slice(0, 5))
      .join(", ");
  const working = () => job().phase !== "idle";
  const limited = () => props.now < job().historyRetryAt;
  const state = () => {
    if (!props.online) return "Disconnected";
    if (working())
      return (
        (job().phase === "history"
          ? "Checking pool history · "
          : "Analyzing · ") + active()
      );
    if (stale()) return "Awaiting fresh scan";
    if (book().model === "Chronos unavailable") return "Model unavailable";
    if (limited() && job().warming.length)
      return "Pool rate limited · collecting live samples";
    if (job().ready.length) return "Ready for inference";
    if (job().covered.length) return "Scan complete";
    return job().warming.length ? "Collecting samples" : "No eligible tokens";
  };
  const latest = createMemo(() => {
    const unique = new Map<string, Forecast>();
    for (const f of book().forecasts)
      if (f.manual === false && !unique.has(f.mint)) unique.set(f.mint, f);
    return [...unique.values()].slice(0, 32);
  });
  const total = () =>
    job().covered.length + job().ready.length + job().warming.length;
  const pending = () => [...job().ready, ...job().warming];
  const current = (f: Forecast) =>
    props.online && !stale() && f.time === book().updated;
  return (
    <section class="pulsebox" aria-label="Chronos activity">
      <button
        class="pulsehead"
        aria-expanded={expanded()}
        onClick={() => toggle((v) => !v)}
      >
        <span class="pulsetitle">
          <Activity size={17} classList={{ running: working() }} /> Chronos-2
        </span>
        <span class="pulsestate" aria-live="polite">
          {state()}
        </span>
        <span class="pulsecounts">
          <b>
            {job().covered.length}/{total()}
          </b>{" "}
          forecasted · <b>{job().ready.length}</b> ready ·{" "}
          <b>{job().warming.length}</b> warming
        </span>
        <Show when={latest()[0]}>
          {(f) => (
            <span class="pulselast">
              Last auto · {f().symbol}{" "}
              <b
                class={
                  f().signal === "Buy"
                    ? "up"
                    : f().signal === "Sell"
                      ? "down"
                      : ""
                }
              >
                {f().signal}
              </b>{" "}
              · {clock(f().generated ?? f().time)}
            </span>
          )}
        </Show>
        <ChevronDown size={17} class="fold" />
      </button>
      <Show when={expanded()}>
        <div class="pulsebody">
          <div>
            <header>
              <strong>Latest automatic predictions</strong>
              <button onClick={props.performance}>Compare thresholds →</button>
            </header>
            <p>
              One per mint · 3 steps ·{" "}
              {book().mode === "market" ? "Solana mainnet" : "Synthetic"}{" "}
              <Help text="Buy, Wait and Sell combine the three-step forecast with RSI. Plain Chronos uses the median and downside instead. Click a mint to open a retained chart." />
            </p>
            <div class="scroll">
              <table>
                <thead>
                  <tr>
                    <th>Mint</th>
                    <th>Signal</th>
                    <th>Median (SOL)</th>
                    <th>Move</th>
                    <th>Inputs</th>
                    <th>Origin</th>
                  </tr>
                </thead>
                <tbody>
                  <For
                    each={latest()}
                    fallback={
                      <tr>
                        <td colSpan={6}>
                          Waiting for the first automatic forecast.
                        </td>
                      </tr>
                    }
                  >
                    {(f) => {
                      const move = () => 100 * (f.median / f.start - 1);
                      return (
                        <tr>
                          <td>
                            <button
                              title={f.mint}
                              disabled={!f.inputs || !f.steps}
                              onClick={() => props.openChart(f)}
                            >
                              {f.symbol} · {f.mint.slice(0, 5)}
                            </button>
                          </td>
                          <td
                            class={
                              f.signal === "Buy"
                                ? "up"
                                : f.signal === "Sell"
                                  ? "down"
                                  : ""
                            }
                          >
                            {f.signal}
                          </td>
                          <td>{price(f.median)}</td>
                          <td class={tone(move())}>{delta(move())}%</td>
                          <td>
                            {f.count} ·{" "}
                            {f.source === "pool" ? "Pool + live" : "Live"}
                          </td>
                          <td>
                            {current(f)
                              ? "Current"
                              : new Date(f.time).toLocaleDateString()}{" "}
                            · {clock(f.time)}
                          </td>
                        </tr>
                      );
                    }}
                  </For>
                </tbody>
              </table>
            </div>
          </div>
          <div>
            <header>
              <strong>Sample progress</strong>
              <Help text="Counts cover the last scan's forecast pool, including pinned and held tokens. Ready includes active inference. Warm-up requires 15 continuous samples or a validated SOL history. Forecasts may include manual requests." />
            </header>
            <p>
              {limited()
                ? "Pool history rate limited until " +
                  clock(job().historyRetryAt) +
                  ". "
                : job().missed
                  ? "Insufficient pool history for " +
                    job().missed +
                    " mint(s). "
                  : ""}
              {total()} tracked for forecasting · {book().tokens.length}{" "}
              discovered
            </p>
            <div class="scroll">
              <For each={pending()} fallback={<p>No pending samples.</p>}>
                {(id) => {
                  const n = () => book().history[id]?.length ?? 0;
                  const ready = () => job().ready.includes(id);
                  return (
                    <div class="warmrow" title={id}>
                      <span>
                        {token(id)} · {id.slice(0, 5)}
                      </span>
                      <progress
                        aria-label={token(id) + " sample progress"}
                        max="15"
                        value={ready() ? 15 : n()}
                      />
                      <span>
                        {job().active.includes(id)
                          ? job().phase === "model"
                            ? "Analyzing"
                            : "Checking"
                          : ready()
                            ? "Ready"
                            : n() + " / 15"}
                      </span>
                    </div>
                  );
                }}
              </For>
            </div>
          </div>
        </div>
      </Show>
    </section>
  );
}
