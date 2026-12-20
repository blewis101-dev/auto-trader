import { render } from "solid-js/web";
import {
  createSignal,
  createMemo,
  For,
  Show,
  onCleanup,
  onMount,
} from "solid-js";
import { createStore, reconcile, unwrap } from "solid-js/store";
import { ForecastChart } from "./ForecastChart";
import {
  Orbit,
  Play,
  Pause,
  SlidersHorizontal,
  Search,
  ArrowUpRight,
  Activity,
  ScanLine,
  BrainCircuit,
  ChevronRight,
} from "lucide-solid";
import {
  SOL,
  mark,
  value,
  stale,
  type Snapshot,
  type Command,
  type Mode,
  type Forecast,
} from "../shared/model";
import { Line, Coin, num, price, delta, usd, tone, clock } from "./visuals";
import { Settings } from "./settings";
import "./style.css";

function App() {
  const [state, set] = createStore<Partial<Snapshot>>({});
  const [online, connect] = createSignal(false);
  const [error, warn] = createSignal("");
  const [waiting, wait] = createSignal(false);
  const [chart, setChart] = createSignal<Forecast>();
  const openChart = (f: Forecast) => setChart(structuredClone(unwrap(f)));
  onMount(() => {
    const stream = new EventSource("/api/events");
    stream.onmessage = (e) => {
      set(reconcile(JSON.parse(e.data), { key: null, merge: true }));
      connect(true);
    };
    stream.onerror = () => connect(false);
    onCleanup(() => stream.close());
  });
  async function send(c: Command) {
    if (waiting() || !online()) return false;
    wait(true);
    warn("");
    try {
      const response = await fetch("/api/action", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ ...c, account: state.book?.mode }),
      });
      if (!response.ok) throw Error(await response.text());
      if (c.type === "forecast") {
        if (response.status === 204)
          throw Error("Forecast unavailable. Please retry.");
        openChart(await response.json());
      }
      return true;
    } catch (e) {
      warn(e instanceof Error ? e.message : "Connection unavailable");
      return false;
    } finally {
      wait(false);
    }
  }
  return (
    <Show
      when={state.book}
      fallback={
        <div class="empty">Connecting to the local trading engine…</div>
      }
    >
      <Dashboard
        openChart={openChart}
        state={state as Snapshot}
        send={send}
        online={online()}
        pending={waiting()}
        error={error()}
        clear={() => warn("")}
      />
      <Show when={chart()} keyed>
        {(report) => (
          <ForecastChart
            report={report}
            book={state.book!}
            close={() => setChart(undefined)}
          />
        )}
      </Show>
    </Show>
  );
}

const pages = ["Discovery", "Positions", "Trade history", "Forecasts"];
function Dashboard(props: {
  openChart: (f: Forecast) => void;
  state: Snapshot;
  send: (c: Command) => Promise<boolean>;
  online: boolean;
  pending: boolean;
  error: string;
  clear: () => void;
}) {
  const b = () => props.state.book;
  const [tab, go] = createSignal(0);
  const [selected, select] = createSignal("");
  const [mintInput, setMintInput] = createSignal("");
  const [pinning, setPinning] = createSignal(false);
  const pinned = (mint: string) => b().watched?.includes(mint) ?? false;
  const pin = async (mint: string) => {
    if (!mint || props.pending) return;
    setPinning(true);
    try {
      if (await props.send({ type: "watch", mint })) {
        search("");
        filter(false);
        select(mint);
        setMintInput("");
        go(0);
      }
    } finally {
      setPinning(false);
    }
  };
  const [settings, configure] = createSignal(false);
  const [query, search] = createSignal("");
  const [eligible, filter] = createSignal(false);
  const [now, setNow] = createSignal(Date.now());
  const timer = setInterval(() => setNow(Date.now()), 1000);
  onCleanup(() => clearInterval(timer));
  const disabled = () => props.pending || !props.online;
  const market = () => b().mode === "market";
  const tokens = createMemo(() =>
    b()
      .tokens.filter(
        (t) =>
          (!eligible() || !t.flags.length) &&
          [t.name, t.symbol, t.mint].some((s) =>
            s.toLowerCase().includes(query().toLowerCase()),
          ),
      )
      .sort((a, c) => Number(pinned(c.mint)) - Number(pinned(a.mint))),
  );
  const asset = createMemo(
    () => b().tokens.find((t) => t.mint === selected()) ?? tokens()[0],
  );
  const position = () => b().positions.find((p) => p.mint === asset()?.mint);
  const forecast = () => b().forecasts.find((f) => f.mint === asset()?.mint);
  const closed = createMemo(() => b().fills.filter((f) => f.side === "Sell"));
  const realized = createMemo(() =>
    closed().reduce((s, f) => s + (f.pnl ?? 0), 0),
  );
  const net = createMemo(() => value(b()) - b().initial);
  const resolved = createMemo(() =>
    b().forecasts.filter((f) => f.actual !== undefined),
  );
  const winRate = () =>
    closed().length
      ? num(
          (100 * closed().filter((f) => f.pnl! > 0).length) / closed().length,
          1,
        ) + "%"
      : "—";
  const accuracy = () =>
    resolved().length
      ? num(
          (100 *
            resolved().filter(
              (f) =>
                Math.sign(f.actual! - f.start) ===
                Math.sign(f.median - f.start),
            ).length) /
            resolved().length,
          1,
        ) + "%"
      : "—";
  const drawdown = createMemo(() => {
    let peak = b().initial,
      worst = 0;
    for (const p of b().equity) {
      peak = Math.max(peak, p.value);
      worst = Math.max(worst, 1 - p.value / peak);
    }
    return worst * 100;
  });
  const chart = createMemo(() => b().equity.slice(-100));
  const message = () =>
    props.error ||
    (!props.online
      ? "Disconnected. Displaying last known values."
      : b().message);
  const changeMode = async (mode: Mode) => {
    if (await props.send({ type: "select", mode })) {
      search("");
      select("");
      go(0);
    }
  };
  return (
    <>
      <div class="top">
        <header class="wrap">
          <div class="brand">
            <Orbit size={29} />
            Orbit <small>Paper trading</small>
          </div>
          <div class="controls">
            <span class="feed" classList={{ off: !props.online }}>
              <i />
              {props.online ? "Connected" : "Offline"}
            </span>
            <select
              aria-label="Market feed"
              value={b().mode}
              onChange={(e) => {
                const mode = e.currentTarget.value as Mode;
                e.currentTarget.value = b().mode;
                void changeMode(mode);
              }}
              disabled={disabled()}
            >
              <option value="sandbox">Synthetic market</option>
              <option value="market">Solana mainnet</option>
            </select>
            <button aria-label="Trading rules" onClick={() => configure(true)}>
              <SlidersHorizontal size={17} />
            </button>
          </div>
        </header>
      </div>
      <main class="wrap">
        <header class="headline">
          <div>
            <h1>Trading desk</h1>
            <p>
              {market()
                ? "Jupiter · " +
                  (b().slot
                    ? "confirmed slot " + b().slot
                    : b().updated
                      ? "RPC unverified"
                      : "loading mainnet…")
                : "Synthetic prices · 5s steps"}{" "}
              ·{" "}
              {b().updated
                ? "Updated " + clock(b().updated)
                : "Waiting for feed"}
            </p>
          </div>
          <div class="controls">
            <span class="strategy">
              {b().rules.strategy} · {b().rules.size} SOL
            </span>
            <button
              class={b().auto ? "pause" : "primary"}
              title={b().auto ? "Pause automatic paper entries and exits" : "Enable automatic paper entries and exits on each refresh"}
              disabled={disabled()}
              onClick={() => props.send({ type: "auto", enabled: !b().auto })}
            >
              {b().auto ? <Pause size={16} /> : <Play size={16} />}
              {b().auto ? "Pause bot" : "Start bot"}
            </button>
          </div>
        </header>
        <Show when={message()}>
          <button class="notice" onClick={props.clear}>
            {message()}
          </button>
        </Show>
        <Show
          when={b().positions.some((p) =>
            b().tokens.some((t) => t.mint === p.mint && stale(t, now())),
          )}
        >
          <p class="notice">
            Stale marks included in equity. Automatic exits require fresh data.
          </p>
        </Show>
        <section class="summary">
          <article class="panel portfolio">
            <header>
              <span>Portfolio equity</span>
              <span class="subtle">Last {chart().length} samples</span>
            </header>
            <div class="balance">
              {num(value(b()))} <span>SOL</span>
              <small class={tone(net())}>
                {delta((100 * net()) / b().initial)}%
              </small>
            </div>
            <Line data={chart()} />
            <header class="subtle">
              <span>{clock(chart()[0].time)}</span>
              <span>{clock(chart().at(-1)!.time)}</span>
            </header>
          </article>
          <article class="panel metrics">
            <div>
              Available SOL<b>{num(b().cash / SOL)}</b>
            </div>
            <div>
              Net P&L · SOL<b class={tone(net())}>{delta(net(), 5)}</b>
            </div>
            <div>
              Realized · SOL
              <b class={tone(realized())}>{delta(realized(), 5)}</b>
            </div>
            <div>
              Open positions
              <b>
                {b().positions.length} <span>/ {b().rules.maxPositions}</span>
              </b>
            </div>
            <div>
              Win rate<b>{winRate()}</b>
            </div>
            <div>
              Peak drawdown<b>{num(drawdown())}%</b>
            </div>
          </article>
        </section>
        <section class="workspace">
          <article class="panel list">
            <nav>
              <For each={pages}>
                {(page, i) => (
                  <button
                    classList={{ active: tab() === i() }}
                    onClick={() => go(i())}
                  >
                    {page}
                    {i() === 1 && <small>{b().positions.length}</small>}
                  </button>
                )}
              </For>
            </nav>
            <Show when={tab() === 0}>
              <Show when={market()}>
                <form
                  class="watch"
                  onSubmit={(e) => {
                    e.preventDefault();
                    void pin(mintInput().trim());
                  }}
                >
                  <input
                    aria-label="Solana mint address"
                    placeholder="Paste a mainnet mint address"
                    spellcheck={false}
                    maxLength={64}
                    value={mintInput()}
                    onInput={(e) => setMintInput(e.currentTarget.value)}
                  />
                  <button
                    disabled={
                      disabled() || props.state.busy || !mintInput().trim()
                    }
                  >
                    {pinning() ? "Loading…" : "Load & pin"}
                  </button>
                </form>
              </Show>
              <div class="filters">
                <label>
                  <Search size={16} />
                  <input
                    placeholder="Search token or mint"
                    value={query()}
                    onInput={(e) => search(e.currentTarget.value)}
                  />
                </label>
                <button
                  classList={{ lit: eligible() }}
                  onClick={() => filter(!eligible())}
                >
                  <ScanLine size={15} />
                  Eligible only
                </button>
              </div>
            </Show>
            <Show when={tab() === 3}>
              <p class="caption">
                {b().model} · {accuracy()} direction accuracy ·{" "}
                {resolved().length} resolved
              </p>
            </Show>
            <div class="scroll">
              <Show keyed when={tab() + 1}>
                {(page) => (
                  <table>
                    <thead>
                      <tr>
                        <For
                          each={
                            [
                              [
                                "Token",
                                "Price · SOL",
                                market() ? "5m" : "5 steps",
                                "Liquidity",
                                "Trend",
                                "Screen",
                              ],
                              [
                                "Token",
                                "Cost · SOL",
                                "Mark · SOL",
                                "Open P&L",
                                "",
                              ],
                              [
                                "Fill",
                                "Token",
                                "Net SOL",
                                "P&L",
                                "Reason",
                                "Time",
                              ],
                              ["Token", "Start", "Median", "Actual", "Time"],
                            ][page - 1]
                          }
                        >
                          {(h) => <th>{h}</th>}
                        </For>
                      </tr>
                    </thead>
                    <tbody>
                      {page === 1 && (
                        <For each={tokens()}>
                          {(t) => (
                            <tr
                              class="click"
                              classList={{ chosen: asset()?.mint === t.mint }}
                              onClick={() => select(t.mint)}
                            >
                              <td>
                                <button class="plain">
                                  <Coin symbol={t.symbol} />
                                  {t.symbol}
                                  {pinned(t.mint) && (
                                    <small class="pass">Pinned</small>
                                  )}
                                </button>
                              </td>
                              <td>{price(t.price)}</td>
                              <td class={tone(t.change)}>{delta(t.change)}%</td>
                              <td>{usd(t.liquidity)}</td>
                              <td>
                                <Line mini data={b().history[t.mint] ?? []} />
                              </td>
                              <td>
                                <small class={t.flags.length ? "flag" : "pass"}>
                                  {t.flags.length ? "Blocked" : "Eligible"}
                                </small>
                              </td>
                            </tr>
                          )}
                        </For>
                      )}
                      {page === 2 && (
                        <For each={b().positions}>
                          {(p) => {
                            const current = () =>
                              mark(
                                p,
                                b().tokens.find((t) => t.mint === p.mint)!,
                              );
                            const pnl = () => current() - p.cost / SOL;
                            return (
                              <tr class="click" onClick={() => select(p.mint)}>
                                <td>
                                  <button class="plain">
                                    <Coin symbol={p.symbol} />
                                    {p.symbol}
                                  </button>
                                </td>
                                <td>{num(p.cost / SOL, 5)}</td>
                                <td>{num(current(), 5)}</td>
                                <td class={tone(pnl())}>{delta(pnl(), 5)}</td>
                                <td>
                                  <ChevronRight size={15} />
                                </td>
                              </tr>
                            );
                          }}
                        </For>
                      )}
                      {page === 3 && (
                        <For each={b().fills.slice(0, 200)}>
                          {(f) => (
                            <tr
                              title={
                                f.mint +
                                " · " +
                                f.strategy +
                                " · " +
                                f.latency +
                                "ms · fee " +
                                f.fee +
                                " SOL"
                              }
                            >
                              <td class={f.side === "Buy" ? "up" : "down"}>
                                {f.side}
                              </td>
                              <td>{f.symbol}</td>
                              <td>{num(f.sol, 5)}</td>
                              <td class={tone(f.pnl ?? 0)}>
                                {f.pnl === undefined ? "—" : delta(f.pnl, 5)}
                              </td>
                              <td>{f.reason}</td>
                              <td>{clock(f.time)}</td>
                            </tr>
                          )}
                        </For>
                      )}
                      {page === 4 && (
                        <For each={b().forecasts.slice(0, 200)}>
                          {(f) => (
                            <tr title={f.mint}>
                              <td>
                                <Show
                                  when={f.inputs?.length && f.steps?.length}
                                  fallback={f.symbol}
                                >
                                  <button
                                    class="plain"
                                    aria-label={"View " + f.symbol + " chart"}
                                    onClick={() => props.openChart(f)}
                                  >
                                    <Activity size={15} />
                                    {f.symbol}
                                  </button>
                                </Show>
                                <Show when={f.signal}>
                                  {" "}
                                  <small
                                    class={
                                      f.signal === "Buy"
                                        ? "up"
                                        : f.signal === "Sell"
                                          ? "down"
                                          : ""
                                    }
                                  >
                                    {f.signal}
                                  </small>
                                </Show>
                              </td>
                              <td>{price(f.start)}</td>
                              <td>{price(f.median)}</td>
                              <td>{f.actual ? price(f.actual) : "—"}</td>
                              <td>{clock(f.time)}</td>
                            </tr>
                          )}
                        </For>
                      )}
                    </tbody>
                  </table>
                )}
              </Show>
              <Show
                when={
                  ![tokens(), b().positions, b().fills, b().forecasts][tab()]
                    .length
                }
              >
                <div class="empty">
                  <Activity />{" "}
                  {
                    [
                      "No matching tokens",
                      "No open positions",
                      "Your paper fills will appear here",
                      "Waiting for Chronos-2 forecasts",
                    ][tab()]
                  }
                </div>
              </Show>
            </div>
          </article>
          <aside class="panel">
            <Show when={asset()} fallback={<p>Select an asset to inspect.</p>}>
              {(token) => (
                <>
                  <header>
                    <div class="brand">
                      <Coin symbol={token().symbol} />
                      {token().symbol}
                    </div>
                    {market() && (
                      <a
                        href={
                          "https://explorer.solana.com/address/" + token().mint
                        }
                        target="_blank"
                        rel="noreferrer"
                      >
                        Explorer <ArrowUpRight size={14} />
                      </a>
                    )}
                  </header>
                  <p class="mint">{token().mint}</p>
                  <Show when={market()}>
                    <p>
                      {token().discovery?.join(" · ") ||
                        "Outside rankings · manual entries only"}
                    </p>
                  </Show>
                  <Show when={market()}>
                    <button
                      class="pin"
                      disabled={disabled() || props.state.busy}
                      onClick={() =>
                        pinned(token().mint)
                          ? props.send({ type: "unwatch", mint: token().mint })
                          : pin(token().mint)
                      }
                    >
                      {pinned(token().mint) ? "Unpin" : "Pin to discovery"} ·{" "}
                      {b().watched?.length ?? 0}/20
                    </button>
                  </Show>
                  <div class="quote">
                    {price(token().price)} <span>SOL</span>
                  </div>
                  <Line data={b().history[token().mint] ?? []} />
                  <header>
                    Organic score<b>{num(token().organic, 0)} / 100</b>
                  </header>
                  <header>
                    Liquidity<b>{usd(token().liquidity)}</b>
                  </header>
                  <header>
                    Chronos-2 <b>{market() ? "3 min" : "15 sec"}</b>
                  </header>
                  <button
                    class="wide trigger"
                    title="Generate a single forecast and open its chart"
                    disabled={
                      disabled() ||
                      !!props.state.forecasting ||
                      stale(token(), now())
                    }
                    onClick={() =>
                      props.send({ type: "forecast", mint: token().mint })
                    }
                  >
                    <Activity size={16} />
                    {props.state.forecasting ? "Forecasting…" : "Run Chronos-2"}
                  </button>
                  <p>
                    {b().history[token().mint]?.length ?? 0} local samples
                    {market() && (b().history[token().mint]?.length ?? 0) < 15
                      ? " · Will request SOL pool history"
                      : ""}
                  </p>
                  <Show
                    when={forecast()}
                    fallback={
                      <p>
                        {b().model === "Chronos offline"
                          ? b().model
                          : "No forecast for this token"}
                      </p>
                    }
                  >
                    {(f) => (
                      <div class="prediction">
                        <header>
                          {clock(f().time)}
                          <strong class={tone(f().median - f().start)}>
                            {delta((f().median / f().start - 1) * 100)}%
                          </strong>
                        </header>
                        <p>
                          {f().count}{" "}
                          {f().source === "pool"
                            ? "samples including SOL pool history"
                            : "local samples"}{" "}
                          · SOL
                        </p>
                        <div class="steps">
                          <span>Step</span>
                          <span>P10</span>
                          <span>Median</span>
                          <span>P90</span>
                          <For each={f().steps ?? [f()]}>
                            {(step, i) => (
                              <>
                                <span>
                                  +
                                  {(f().steps ? i() + 1 : 3) *
                                    (market() ? 1 : 5)}
                                  {market() ? "m" : "s"}
                                </span>
                                <span>{step.low.toPrecision(4)}</span>
                                <b>{step.median.toPrecision(4)}</b>
                                <span>{step.high.toPrecision(4)}</span>
                              </>
                            )}
                          </For>
                        </div>
                        <Show when={f().inputs?.length && f().steps?.length}>
                          <button
                            class="fc-link"
                            onClick={() => props.openChart(f())}
                          >
                            View chart · {f().signal}
                          </button>
                        </Show>
                      </div>
                    )}
                  </Show>
                  <For each={token().flags}>
                    {(s) => <p class="flag">{s}</p>}
                  </For>
                  <button
                    class="primary wide"
                    disabled={
                      disabled() ||
                      (!position() &&
                        (!!token().flags.length || stale(token(), now())))
                    }
                    onClick={() =>
                      props.send({
                        type: position() ? "sell" : "buy",
                        mint: token().mint,
                      })
                    }
                  >
                    {position()
                      ? "Sell full position"
                      : "Paper buy · " + b().rules.size + " SOL"}
                  </button>
                  <button
                    class="wide"
                    disabled={disabled() || !props.state.agentReady}
                    onClick={() =>
                      props.send({ type: "review", mint: token().mint })
                    }
                  >
                    <BrainCircuit size={17} />
                    {props.state.agentReady
                      ? "DeepAgent review"
                      : "DeepAgent · key required"}
                  </button>
                  {b().review?.mint === token().mint && (
                    <p>{b().review?.text}</p>
                  )}
                </>
              )}
            </Show>
          </aside>
        </section>
      </main>
      <Show when={settings()}>
        <Settings
          rules={b().rules}
          send={props.send}
          close={() => configure(false)}
        />
      </Show>
    </>
  );
}
render(() => <App />, document.getElementById("root")!);
