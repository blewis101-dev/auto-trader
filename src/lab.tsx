import { createMemo, createSignal, For, Show, Switch, Match } from "solid-js";
import {
  horizons,
  type Arena,
  type Bot,
  type Snapshot,
  type Command,
  type Replay,
  type Book,
} from "../shared/model";
import { performanceOf, forecastQuality, describe } from "../shared/research";
import { clock, price, usd, num, delta, tone, Line } from "./visuals";
import { Help } from "./help";
import { signalComparison } from "../shared/indicators";
import "./lab.css";

export const sections = [
  "Desk",
  "Watchtower",
  "Arena",
  "Performance",
  "Replay",
  "Journal",
  "Intelligence",
  "Health",
];
export const guide = [
  "Start bot manages this paper account. Run Chronos opens one forecast. Pause all stops the desk and comparison portfolios.",
  "Follow price stages, activity and screening across refreshes. Pinned mints stay tracked outside the rankings.",
  "Ten independent paper portfolios. AI-assisted entries require OpenRouter. This switch is independent of Start bot.",
  "Compare predictions with subsequent prices, including a simple unchanged-price baseline.",
  "Reprocess saved frames in timestamp order. Only forecasts available at the decision are used.",
  "Inspect entries, exits and rejection reasons. The newest 250 decisions are shown.",
  "Optional model reviews are advisory. Requests include market and simulated trading data.",
  "Monitor data age, model throughput, provider failures and archive status.",
];
const fmt = (v: number | null, d = 2) =>
  v != null && Number.isFinite(v) ? num(v, d) : "—";
const pct = (v: number | null) =>
  v != null && Number.isFinite(v) ? fmt(v, 1) + "%" : "—";
type Counter = "skipped" | "failed";
function Breakdown(props: { bot: Bot; kind: Counter; close: () => void }) {
  const total = () => props.bot[props.kind];
  const skips = () => props.kind === "skipped";
  const rows = createMemo(() => {
    const rows = Object.entries(props.bot.breakdown?.[props.kind] ?? {})
      .map(([reason, details]) => ({ reason, ...details }))
      .sort((a, b) => b.count - a.count);
    const prior = total() - rows.reduce((n, row) => n + row.count, 0);
    if (prior > 0)
      rows.push({ reason: "Before tracking began", count: prior, time: 0 });
    return rows;
  });
  return (
    <dialog
      class="breakdown"
      aria-labelledby="reason-title"
      ref={(el) =>
        queueMicrotask(() => {
          if (el.isConnected) el.showModal();
        })
      }
      onClose={props.close}
    >
      <header>
        <div>
          <span>{props.bot.strategy}</span>
          <h2 id="reason-title">
            {total().toLocaleString()}{" "}
            {skips() ? "skipped cycles" : "failed orders"}
          </h2>
        </div>
        <button onClick={props.close}>Close</button>
      </header>
      <p>
        {skips()
          ? "One reason per cycle without a new entry. If several checks blocked candidates, the most common reason at the furthest stage reached is shown."
          : "Each rejected simulated order counts once. A failed order and a skipped entry can occur in the same cycle."}
      </p>
      <For
        each={rows()}
        fallback={
          <p>No {skips() ? "skips" : "failures"} recorded for this strategy.</p>
        }
      >
        {(row) => (
          <div class="bucket">
            <header>
              <b>{row.reason}</b>
              <span>
                {row.count.toLocaleString()} ·{" "}
                {pct((100 * row.count) / total())}
              </span>
            </header>
            <div class="track">
              <div
                style={{
                  width: (100 * row.count) / total() + "%",
                  "background-color": row.time
                    ? skips()
                      ? "#ffc467"
                      : "var(--red)"
                    : "var(--muted)",
                }}
              />
            </div>
            <span>
              {row.time
                ? "Latest · " +
                  new Date(row.time).toLocaleString() +
                  (row.example ? " · " + row.example : "")
                : "Only the total was saved for these earlier events."}
            </span>
          </div>
        )}
      </For>
    </dialog>
  );
}
function RouterStatus(props: { state: Snapshot }) {
  const r = () => props.state.router;
  const arena = () => props.state.book.arena;
  return (
    <article>
      <header>
        <h3>
          DeepAgent · OpenRouter{" "}
          <Help text="Up to three quantitative candidates per review. Market, identity, forecast and risk specialists may veto. Ranking selects from the survivors or abstains. A missing or late review cannot trigger a buy." />
        </h3>
        <b class={r().configured ? "up" : ""}>
          {!r().configured
            ? "Skipped · no key"
            : props.state.book.mode === "sandbox"
              ? "Mainnet only"
              : r().runtime !== "Ready"
                ? r().runtime
                : r().busy
                  ? "Reviewing shortlist"
                  : !arena()?.enabled
                    ? "Arena paused"
                    : "Configured"}
        </b>
      </header>
      <p>
        {r().model} · Minimum interval {r().interval} s ·{" "}
        {arena()?.reviews ?? 0} automatic reviews · {arena()?.calls ?? 0}{" "}
        specialist calls
      </p>
      <Show
        when={!r().configured}
        fallback={
          <p>
            Automatic reviews send selected market and position metrics to
            OpenRouter. Each review invokes up to five specialists. Provider
            charges may apply.
          </p>
        }
      >
        <p>
          Set OPENROUTER_API_KEY in the local .env to enable paid mainnet
          reviews. Orbit reloads it automatically. Other portfolios continue
          locally.
        </p>
      </Show>
      <Show when={arena()?.advisory}>
        {(ad) => (
          <details class="outlook">
            <summary>
              Last review · {clock(ad().completed)} · {ad().elapsed} ms ·{" "}
              {ad().tokens || "—"} tokens ·{" "}
              {ad().selected
                ? "Selected " + ad().selected!.slice(0, 8)
                : "No selection"}
            </summary>
            <p>{ad().notes.join("\n")}</p>
          </details>
        )}
      </Show>
    </article>
  );
}
function Ranking(props: { arena: Arena; disabledAI?: boolean }) {
  const [which, pick] = createSignal("Momentum");
  const [counter, show] = createSignal<Counter>();
  const active = () => props.arena.bots.find((b) => b.strategy === which())!;
  return (
    <>
      <p>
        {props.arena.ticks} cycles · Started{" "}
        {new Date(props.arena.started).toLocaleString()} ·{" "}
        {props.arena.bots[0].initial} SOL each · Entry on next sample · Market{" "}
        {props.arena.regime ?? "warming"}
        <Show
          when={props.arena.bots.some(
            (b) => (b.joined ?? 0) > props.arena.started,
          )}
        >
          <br />
          New portfolios joined{" "}
          {new Date(
            props.arena.bots.find((b) => (b.joined ?? 0) > props.arena.started)!
              .joined!,
          ).toLocaleString()}
          . Use Replay for equal observation windows.
        </Show>
      </p>
      <div class="scroll">
        <table>
          <thead>
            <tr>
              <th>Strategy</th>
              <th>Equity</th>
              <th>Return</th>
              <th>Closed</th>
              <th>Win %</th>
              <th>Drawdown</th>
              <th>
                Factor{" "}
                <Help text="Gross gains divided by absolute losses on completed trades. A dash indicates no losses or no trades." />
              </th>
              <th>Avg SOL</th>
              <th>Fees</th>
              <th>Avg min</th>
              <th>
                Risk ratio{" "}
                <Help text="Mean divided by standard deviation of sampled equity returns. Unannualized. Compare only equal observation windows." />
              </th>
              <th>
                Skips{" "}
                <Help text="Cycles without a qualifying new entry. Select a count for the primary reasons." />
              </th>
              <th>
                Fails{" "}
                <Help text="Rejected simulated orders. Select a count for the execution breakdown." />
              </th>
            </tr>
          </thead>
          <tbody>
            <For each={props.arena.bots}>
              {(b) => {
                const metrics = createMemo(() => b.metrics ?? performanceOf(b));
                return (
                  <tr
                    class="click"
                    classList={{ chosen: which() === b.strategy }}
                    onClick={() => pick(b.strategy)}
                  >
                    <td>
                      <button class="plain" title={describe[b.strategy]}>
                        {b.strategy}
                        {b.strategy === "AI-assisted" && props.disabledAI
                          ? " · off"
                          : ""}
                      </button>
                      <Show when={(b.joined ?? 0) > props.arena.started}>
                        <span class="subtle">Joined later</span>
                      </Show>
                    </td>
                    <td>{fmt(metrics().v, 4)}</td>
                    <td class={tone(metrics().net)}>{pct(metrics().pct)}</td>
                    <td>{metrics().n}</td>
                    <td>{pct(metrics().win)}</td>
                    <td>{pct(metrics().drawdown)}</td>
                    <td>{fmt(metrics().factor)}</td>
                    <td>{fmt(metrics().expected, 5)}</td>
                    <td>{fmt(metrics().fees, 6)}</td>
                    <td>{fmt(metrics().minutes, 1)}</td>
                    <td>{fmt(metrics().ratio, 3)}</td>
                    <For each={["skipped", "failed"] as const}>
                      {(kind) => (
                        <td>
                          <button
                            class="reason-count"
                            classList={{
                              failure: kind === "failed" && b.failed > 0,
                            }}
                            aria-label={
                              b.strategy +
                              " · " +
                              b[kind] +
                              " " +
                              kind +
                              " · view reasons"
                            }
                            onClick={(e) => {
                              e.stopPropagation();
                              pick(b.strategy);
                              show(kind);
                            }}
                          >
                            {b[kind].toLocaleString()}{" "}
                            <span aria-hidden="true">›</span>
                          </button>
                        </td>
                      )}
                    </For>
                  </tr>
                );
              }}
            </For>
          </tbody>
        </table>
      </div>
      <Show when={counter()}>
        {(kind) => (
          <Breakdown
            bot={active()}
            kind={kind()}
            close={() => show(undefined)}
          />
        )}
      </Show>
      <div class="pair">
        <article>
          <header>
            <h3>{active().strategy}</h3>
            <span>{active().positions.length} open</span>
          </header>
          <p>{describe[active().strategy]}</p>
          <Show when={active().basis}>
            <p>{active().basis}</p>
          </Show>
          <Line data={active().equity} />
          <p>
            {active().reason} · {active().halted || "No risk halt"}
          </p>
        </article>
        <article>
          <h3>Recent executions</h3>
          <For
            each={active().fills.slice(0, 5)}
            fallback={<p>No fills yet. Watch for a queued entry.</p>}
          >
            {(f) => (
              <header class="row">
                <span>
                  {clock(f.time)} · {f.side} {f.symbol}
                </span>
                <span>{f.reason}</span>
                <b>{fmt(f.sol, 5)} SOL</b>
              </header>
            )}
          </For>
        </article>
      </div>
      <Show when={active().shortlist?.length}>
        <article>
          <h3>
            Current shortlist{" "}
            <Help text="Score out of 100. Net upside gets 30 points, downside and prior direction accuracy get 15 each, liquidity, organic score, buying pressure and volume acceleration get 10 each. Scores are experimental." />
          </h3>
          <For each={active().shortlist}>
            {(s) => (
              <header class="row">
                <b title={s.mint}>
                  {s.symbol} · {s.mint.slice(0, 6)}
                </b>
                <b class="up">{s.score} / 100</b>
                <span>
                  {s.predicted
                    ? "Median " +
                      delta(s.upside) +
                      "% · downside " +
                      pct(s.downside)
                    : "No timely forecast"}{" "}
                  · est. cost {pct(s.cost)} · {s.resolved} past forecasts
                </span>
              </header>
            )}
          </For>
        </article>
      </Show>
      <p>
        Simulated depth and swap costs, without Jupiter order quotes. Exit
        triggers use sampled marks. Skips count cycles without a qualifying
        entry. Failures count rejected executions.
      </p>
    </>
  );
}
function Metrics(props: { b: Book }) {
  const stop = () => props.b.arena?.rules.stop ?? props.b.rules.stop;
  const study = createMemo(() => signalComparison(props.b.forecasts, stop()));
  const [group, setGroup] = createSignal("All");
  const filtered = () =>
    props.b.forecasts.filter((f) => {
      switch (group()) {
        case "Manual":
          return f.manual === true;
        case "Automatic":
          return f.manual === false;
        case "Auto · pool":
          return f.manual === false && f.source === "pool";
        case "Auto · live":
          return f.manual === false && f.source === "samples";
        case "Organic":
        case "Trending":
          return f.sourceGroup?.includes(group());
        case "Young":
          return (f.ageHours ?? Infinity) < 24;
        case "Thin":
          return (f.depth ?? Infinity) < 100000;
        case "Features":
          return !!f.features?.length;
        case "Prices only":
          return f.features?.length === 0;
        default:
          return true;
      }
    });
  const sources = createMemo(() =>
    Array.from(new Set(props.b.fills.map((f) => f.source ?? "Other"))),
  );
  return (
    <>
      <header>
        <p>
          Resolved accuracy by horizon ·{" "}
          {props.b.mode === "market" ? "1 minute" : "5 seconds"} per step
        </p>
        <select
          aria-label="Forecast cohort"
          value={group()}
          onChange={(e) => setGroup(e.currentTarget.value)}
        >
          <For
            each={[
              "All",
              "Manual",
              "Automatic",
              "Auto · pool",
              "Auto · live",
              "Organic",
              "Trending",
              "Young",
              "Thin",
              "Features",
              "Prices only",
            ]}
          >
            {(key) => (
              <option value={key}>
                {key === "Young"
                  ? "Under 24h"
                  : key === "Thin"
                    ? "Under $100k"
                    : key}
              </option>
            )}
          </For>
        </select>
      </header>
      <div class="scroll">
        <table>
          <thead>
            <tr>
              <th>Horizon</th>
              <th>Resolved</th>
              <th>Direction</th>
              <th>
                MAPE{" "}
                <Help text="Mean absolute percent error relative to the actual price. Lower is better." />
              </th>
              <th>
                Flat MAPE{" "}
                <Help text="Error if every prediction simply repeated the starting price." />
              </th>
              <th>
                P10–90 coverage{" "}
                <Help text="Share of outcomes inside the forecast interval. Nominal coverage is 80%." />
              </th>
              <th>
                Signed move{" "}
                <Help text="Average observed return multiplied by forecast direction. This excludes costs and is not a portfolio return." />
              </th>
            </tr>
          </thead>
          <tbody>
            <For each={horizons}>
              {(h) => {
                const m = createMemo(() => forecastQuality(filtered(), h));
                return (
                  <tr>
                    <td>{props.b.mode === "market" ? h + "m" : 5 * h + "s"}</td>
                    <td>
                      {m().n} / {m().total}
                    </td>
                    <td>{pct(m().correct)}</td>
                    <td>{fmt(m().error, 3)}%</td>
                    <td>{fmt(m().baseline, 3)}%</td>
                    <td>{pct(m().covered)}</td>
                    <td>{fmt(m().edge, 3)}%</td>
                  </tr>
                );
              }}
            </For>
          </tbody>
        </table>
      </div>
      <p>
        Unresolved outcomes include tokens with gaps. Overlapping windows share
        observations. Comparisons may be biased if tokens disappear from
        coverage.
      </p>
      <h3>
        Signal thresholds{" "}
        <Help text="Each row applies a different filter to the same automatic predictions. This comparison does not change the Arena. Sell means an exit signal, never a short." />
      </h3>
      <p>
        All {study().total} automatic forecasts with RSI and a next price,
        independent of the horizon filter above. Median rows use the {stop()}%
        downside limit and compare with the next mark. The current median hurdle
        is 2%.
      </p>
      <div class="scroll">
        <table>
          <thead>
            <tr>
              <th>Filter</th>
              <th>Buy</th>
              <th>Sell</th>
              <th>Wait</th>
              <th>Unresolved</th>
              <th>Resolved</th>
              <th>
                Mints{" "}
                <Help text="Distinct tokens with resolved signals. Many predictions can come from the same token." />
              </th>
              <th>Direction</th>
              <th>
                Signed move{" "}
                <Help text="Mean price change from the next mark to step three, sign reversed for sells. Flat moves count as misses." />
              </th>
            </tr>
          </thead>
          <tbody>
            <For each={study().rows}>
              {(r) => (
                <tr>
                  <td>{r.name}</td>
                  <td>{r.buys}</td>
                  <td>{r.sells}</td>
                  <td>{study().total - r.buys - r.sells}</td>
                  <td>{r.unresolved}</td>
                  <td>{r.n}</td>
                  <td>{r.mints}</td>
                  <td>{pct(r.correct)}</td>
                  <td class={tone(r.move ?? 0)}>
                    {r.move === null ? "—" : delta(r.move, 3) + "%"}
                  </td>
                </tr>
              )}
            </For>
          </tbody>
        </table>
      </div>
      <p>
        Direction compares the next mark with step three. Overlapping
        observations, missing outcomes and repeated mints limit confidence.
        These signals exclude portfolio checks, fills and costs.
      </p>
      <h3>Desk outcomes by entry source</h3>
      <For
        each={sources()}
        fallback={<p>Completed trades will appear here.</p>}
      >
        {(source) => {
          const trades = () =>
            props.b.fills.filter(
              (f) =>
                (f.source ?? "Other") === source && f.tradeProfit !== undefined,
            );
          return (
            <header class="row">
              <span>{source}</span>
              <span>{trades().length} round trips</span>
              <b>
                {delta(
                  trades().reduce((n, f) => n + f.tradeProfit!, 0),
                  5,
                )}{" "}
                SOL
              </b>
            </header>
          );
        }}
      </For>
    </>
  );
}
export function Lab(props: {
  page: string;
  state: Snapshot;
  send: (c: Command) => Promise<boolean>;
  select: (mint: string) => void;
  result?: Replay;
  pending: boolean;
}) {
  const b = () => props.state.book,
    h = () => props.state.health!;
  const [limit, choose] = createSignal(500),
    [split, setSplit] = createSignal(0),
    [cost, setCost] = createSignal(1);
  const [filter, update] = createSignal("");
  const [sort, category] = createSignal("All");
  const rows = () =>
    b().tokens.filter((t) =>
      [
        ...(t.discovery ?? []),
        t.stage,
        t.grade,
        "All",
        ...(b().watched?.includes(t.mint) ? ["Pinned"] : []),
        ...(t.acceleration && t.acceleration >= 1.15 ? ["Accelerating"] : []),
      ].includes(sort()),
    );
  return (
    <section class="panel lab">
      <header>
        <h2>
          {props.page} <Help text={guide[sections.indexOf(props.page)]} />
        </h2>
        <span>
          {b().mode === "market" ? "Mainnet" : "Synthetic"} · Paper only
        </span>
      </header>
      <Switch>
        <Match when={props.page === "Watchtower"}>
          <header>
            <p>
              Stage uses up to 30 continuous samples. Choose a token to inspect
              it.
            </p>
            <select
              aria-label="Watchtower filter"
              value={sort()}
              onChange={(e) => category(e.currentTarget.value)}
            >
              <For
                each={[
                  "All",
                  "Eligible",
                  "Observation",
                  "Restricted",
                  "Rejected",
                  "Pinned",
                  "Organic",
                  "Trending",
                  "Previously ranked",
                  "Recent",
                  "Graduated",
                  "Accelerating",
                  "Momentum",
                  "Pullback",
                  "Consolidation",
                  "Accumulation",
                  "Breakout",
                ]}
              >
                {(s) => <option>{s}</option>}
              </For>
            </select>
          </header>
          <div class="scroll">
            <table>
              <thead>
                <tr>
                  <th>Token</th>
                  <th>
                    Stage{" "}
                    <Help text="A surge of at least 8%, pullback of 5%, quiet base and renewed buying can produce Breakout. Experimental thresholds." />
                  </th>
                  <th>Screen</th>
                  <th>Price · SOL</th>
                  <th>
                    Volume ×{" "}
                    <Help text="Current rolling five-minute volume divided by the earlier window, up to five samples ago." />
                  </th>
                  <th>Buys</th>
                  <th>Liquidity</th>
                  <th>Retained</th>
                  <th>Holders Δ</th>
                  <th>
                    Volatility{" "}
                    <Help text="Root mean square of recent price returns." />
                  </th>
                  <th>Samples</th>
                  <th>Source</th>
                  <th>Identity and flags</th>
                </tr>
              </thead>
              <tbody>
                <For each={rows()}>
                  {(t) => (
                    <tr class="click" onClick={() => props.select(t.mint)}>
                      <td>
                        <button class="plain">{t.symbol}</button>
                      </td>
                      <td>{t.stage ?? "Waiting"}</td>
                      <td>
                        <small class={t.grade === "Eligible" ? "pass" : "flag"}>
                          {t.grade ?? "Pending"}
                        </small>
                      </td>
                      <td>{price(t.price)}</td>
                      <td>{fmt(t.acceleration ?? null)}</td>
                      <td>{pct((t.pressure ?? NaN) * 100)}</td>
                      <td>{usd(t.liquidity)}</td>
                      <td>{pct(t.retention ?? null)}</td>
                      <td>{pct(t.growth ?? null)}</td>
                      <td>{pct(t.volatility ?? null)}</td>
                      <td>{b().history[t.mint]?.length ?? 0}</td>
                      <td>{t.discovery?.join(", ")}</td>
                      <td>
                        {[t.identity, ...t.flags].filter(Boolean).join(" · ") ||
                          "—"}
                      </td>
                    </tr>
                  )}
                </For>
              </tbody>
            </table>
          </div>
          <p>{rows().length} matching tokens</p>
        </Match>
        <Match when={props.page === "Arena"}>
          <header>
            <p>
              Compare ten portfolios using identical market frames. Arena rules
              are frozen at creation. A running Arena resumes on restart. A
              paused Arena stays paused.
            </p>
            <div class="controls">
              <button
                disabled={props.pending}
                onClick={() =>
                  confirm(
                    "Replace all ten Arena portfolios with fresh paper balances and current rules?",
                  ) && props.send({ type: "restartArena" })
                }
              >
                New run
              </button>
              <button
                class="primary"
                disabled={props.pending}
                onClick={() =>
                  props.send({ type: "arena", enabled: !b().arena?.enabled })
                }
              >
                {b().arena?.enabled ? "Pause Arena" : "Start Arena"}
              </button>
            </div>
          </header>
          <Show
            when={b().arena}
            fallback={
              <For each={Object.entries(describe)}>
                {([name, why]) => (
                  <header class="row">
                    <b>{name}</b>
                    <span>{why}</span>
                  </header>
                )}
              </For>
            }
          >
            {(a) => (
              <>
                <Show when={a().lastRecovery}>
                  <p>
                    Restored {new Date(a().lastRecovery!).toLocaleString()} ·{" "}
                    {a().recoveries} recoveries · unfilled entries cleared
                  </p>
                </Show>
                <RouterStatus state={props.state} />
                <Ranking
                  arena={a()}
                  disabledAI={
                    !props.state.router.configured || b().mode !== "market"
                  }
                />
              </>
            )}
          </Show>
        </Match>
        <Match when={props.page === "Replay"}>
          <p>
            Use saved observations with current desk rules. Entry decisions use
            only predictions already available at that time. Resume with a fresh
            portfolio at the selected holdout boundary. AI-assisted replay only
            uses archived reviews and never calls a provider.
          </p>
          <form
            class="controls"
            onSubmit={(e) => {
              e.preventDefault();
              void props.send({
                type: "replay",
                limit: limit(),
                split: split(),
                costs: cost(),
              });
            }}
          >
            <label>
              Recent frames
              <input
                type="number"
                min="10"
                max="1000000"
                value={limit()}
                onChange={(e) => choose(e.currentTarget.valueAsNumber)}
              />
            </label>
            <button
              type="button"
              disabled={h().frames < 10}
              onClick={() => choose(Math.min(h().frames, 1000000))}
            >
              All {h().frames.toLocaleString()} frames
            </button>
            <label>
              Skip first %{" "}
              <Help text="Reserve the later observations for an untouched evaluation. Keep rules fixed before viewing holdout results." />
              <input
                type="number"
                min="0"
                max="90"
                value={split()}
                onChange={(e) => setSplit(e.currentTarget.valueAsNumber)}
              />
            </label>
            <label>
              Cost multiplier
              <input
                type="number"
                min="1"
                max="5"
                step=".1"
                value={cost()}
                onChange={(e) => setCost(e.currentTarget.valueAsNumber)}
              />
            </label>
            <button class="primary" disabled={props.pending}>
              Run replay
            </button>
          </form>
          <Show when={props.result}>
            {(r) => (
              <>
                <p>
                  {r().count} frames through{" "}
                  {new Date(r().last).toLocaleString()} · {r().costs}× costs ·{" "}
                  {r().split}% skipped
                </p>
                <Ranking arena={r().arena} />
              </>
            )}
          </Show>
        </Match>
        <Match when={props.page === "Performance"}>
          <Metrics b={b()} />
        </Match>
        <Match when={props.page === "Journal"}>
          <header>
            <p>Desk decisions · newest first</p>
            <input
              placeholder="Filter token or reason"
              value={filter()}
              onInput={(e) => update(e.currentTarget.value)}
            />
          </header>
          <div class="scroll">
            <For
              each={b().log?.filter((d) =>
                [d.symbol, d.kind, d.reason, d.strategy]
                  .join(" ")
                  .toLowerCase()
                  .includes(filter().toLowerCase()),
              )}
              fallback={
                <p>
                  No matching decisions. Start the desk bot for entry reasoning.
                </p>
              }
            >
              {(d) => (
                <header class="row">
                  <span>
                    {clock(d.time)} · {d.strategy}
                  </span>
                  <b>
                    {d.symbol} · {d.kind}
                  </b>
                  <span>{d.reason}</span>
                </header>
              )}
            </For>
          </div>
          <h3>Execution notes</h3>
          <For each={b().fills.slice(0, 30)}>
            {(f) => (
              <header class="row">
                <b>
                  {f.side} {f.symbol}
                </b>
                <span>
                  {f.reason} · {f.latency} ms
                </span>
                <span>{f.explanation}</span>
              </header>
            )}
          </For>
        </Match>
        <Match when={props.page === "Intelligence"}>
          <RouterStatus state={props.state} />
          <p>
            Request an advisory DeepAgent analysis of recorded outcomes. Sends
            selected research and paper trade data to your configured provider.
            Model charges may apply.
          </p>
          <div class="controls">
            <For each={["Daily", "Post-trade", "Strategy"] as const}>
              {(kind) => (
                <button
                  disabled={!props.state.agentReady || props.pending}
                  onClick={() => props.send({ type: "report", kind })}
                >
                  {kind} review
                </button>
              )}
            </For>
          </div>
          <Show when={!props.state.agentReady}>
            <p>Reviews are disabled until a provider key is configured.</p>
          </Show>
          <For each={b().reports}>
            {(r) => (
              <article>
                <b>
                  {r.kind} · {new Date(r.time).toLocaleString()}
                </b>
                <p>{r.text}</p>
              </article>
            )}
          </For>
        </Match>
        <Match when={props.page === "Health" && h()}>
          <div class="pair">
            <article>
              <h3>
                {h().storage} · {h().frames} frames
              </h3>
              <p>
                {h().detail} · {h().retention} days of research retention
              </p>
              <Show when={h().oldestFrame}>
                <p>
                  Archive from {new Date(h().oldestFrame!).toLocaleString()}{" "}
                  through {new Date(h().lastFrame!).toLocaleString()}
                </p>
              </Show>
              <p>
                {h().supervised ? "Crash recovery on" : "Standalone server"} ·
                Started {new Date(h().bootTime).toLocaleString()}
              </p>
              <p>
                {h().queue} pending writes · Priority fee estimate{" "}
                {b().priorityFee ?? 0} lamports
              </p>
            </article>
            <article>
              <h3>{b().model}</h3>
              <p>
                {b().lastBatch?.join(", ") || "No completed batch"} ·{" "}
                {props.state.chronos.ready.length} ready ·{" "}
                {props.state.chronos.warming.length} warming · up to{" "}
                {h().batchSize} per batch
              </p>
              <p>
                {b().inferenceMs ?? "—"} ms elapsed · {b().cpuMs ?? "—"} CPU ms
              </p>
            </article>
          </div>
          <For
            each={[
              "Discovery",
              "Positions",
              "Watchlist",
              "Chronos",
              "Fees",
              "Replay",
              "DeepAgent",
              "AI review",
            ]}
          >
            {(key) => (
              <header class="row">
                <b>{key}</b>
                <span>
                  {h().active.includes(key)
                    ? "Running"
                    : h().updated[key]
                      ? clock(h().updated[key])
                      : "Idle"}
                </span>
                <span>
                  {h().latencies[key] ?? "—"} ms · {h().failures[key] ?? 0}{" "}
                  failures
                </span>
              </header>
            )}
          </For>
          <p>
            Latest task duration and cumulative errors since launch. Poll
            periods are targets. Jupiter limits and queued requests can delay
            updates.
          </p>
        </Match>
      </Switch>
    </section>
  );
}
