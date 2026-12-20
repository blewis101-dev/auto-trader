import {
  createMemo,
  createSignal,
  For,
  onMount,
  onCleanup,
  Show,
} from "solid-js";
import { X } from "lucide-solid";
import type { Book, Forecast } from "../shared/model";
import { rsi8 } from "../shared/indicators";
import { clock, price, tone, delta } from "./visuals";
import "./forecast.css";
import { describe } from "../shared/research";
import { Help } from "./help";

export function ForecastChart(props: {
  report: Forecast;
  book: Book;
  close: () => void;
}) {
  const f = props.report;
  const samples = f.inputs!;
  const steps = f.steps!;
  const rsi = rsi8(samples);
  const move = (f.median / f.start - 1) * 100;
  const market = props.book.mode === "market";
  const label = (n: number) =>
    n === 0
      ? "Start"
      : (n > 0 ? "+" : "") + n * (market ? 1 : 5) + (market ? "m" : "s");
  const actual = createMemo(
    () =>
      props.book.forecasts
        .find((o) => o.mint === f.mint && o.time === f.time)
        ?.observed?.slice() ??
      f.observed ??
      [],
  );
  const [full, expand] = createSignal(false);
  const [width, resize] = createSignal(800);
  const [hover, inspect] = createSignal<number>();
  const shown = () => (full() ? samples.length : Math.min(18, samples.length));
  const start = () => samples.length - shown();
  const origin = samples.length - 1;
  const end = origin + steps.length;
  const last = () => hover() ?? end;
  const history = () => samples.slice(start());
  const bounds = createMemo(() => {
    const values = [
      ...history(),
      ...steps.flatMap((s) => [s.low, s.high, s.median]),
      ...actual(),
    ];
    const lo = Math.min(...values),
      hi = Math.max(...values);
    const margin = Math.max((hi - lo) * 0.14, f.start * 0.000001);
    return { min: lo - margin, span: hi - lo + margin * 2 };
  });
  const right = () => width() - 20;
  const left = () => (width() < 500 ? 76 : 94);
  const x = (i: number) =>
    left() + ((right() - left()) * (i - start())) / (end - start());
  const y = (p: number) => 235 - (190 * (p - bounds().min)) / bounds().span;
  const ry = (v: number) => 352 - 0.75 * v;
  const path = (series: number[], offset: number, scale = y) =>
    series.map((v, i) => x(i + offset) + "," + scale(v)).join(" ");
  const future = (key: "low" | "median" | "high") => [
    f.start,
    ...steps.map((s) => s[key]),
  ];
  const step = () => steps[last() - origin - 1];
  const signalColor =
    f.signal === "Buy"
      ? "#60e6be"
      : f.signal === "Sell"
        ? "#ff8985"
        : "#ffc467";
  const mark = () => (last() <= origin ? samples[last()] : step().median);
  const description =
    f.signal === "Buy"
      ? "RSI below 30 and median rise above 1%"
      : f.signal === "Sell"
        ? "RSI above 70 and median decline beyond 1%"
        : "RSI and median move do not meet both conditions";
  const token = () => props.book.tokens.find((t) => t.mint === f.mint);
  let dialog!: HTMLDialogElement, plot!: HTMLDivElement;
  onMount(() => {
    dialog.showModal();
    const observer = new ResizeObserver((entries) =>
      resize(Math.max(270, Math.floor(entries[0].contentRect.width))),
    );
    observer.observe(plot);
    onCleanup(() => observer.disconnect());
  });
  return (
    <dialog
      class="forecast-chart"
      ref={dialog}
      aria-labelledby="report-title"
      onClose={props.close}
    >
      <header>
        <div>
          <div class="eyebrow">
            Chronos-2 · {market ? "Solana mainnet" : "Synthetic market"}
          </div>
          <h2 id="report-title">
            {f.symbol} / SOL{" "}
            <span>
              · {new Date(f.time).toLocaleDateString()} {clock(f.time)}
            </span>
          </h2>
        </div>
        <button aria-label="Close forecast" onClick={() => dialog.close()}>
          <X size={18} />
        </button>
      </header>
      <section class="fc-numbers">
        <div>
          Report signal
          <strong style={{ color: signalColor }}>{f.signal}</strong>
        </div>
        <div>
          Start · SOL<strong>{price(f.start)}</strong>
        </div>
        <div>
          {label(3)} median<strong class={tone(move)}>{delta(move)}%</strong>
        </div>
        <div>
          RSI (8)<strong>{f.rsi!.toFixed(1)}</strong>
        </div>
      </section>
      <div class="fc-toolbar">
        <div class="fc-key">
          <span>History</span>
          <span>Median</span>
          <span>P10–P90</span>
          <Show when={actual().length}>
            <span>Observed</span>
          </Show>
        </div>
        <Show when={samples.length > 18}>
          <button
            onClick={() => {
              inspect(undefined);
              expand(!full());
            }}
          >
            {full() ? "Last 18" : "All " + samples.length}
          </button>
        </Show>
      </div>
      <div class="fc-plot" ref={plot}>
        <svg
          width="100%"
          height="382"
          role="img"
          aria-label={
            f.symbol +
            " price history, median forecast, 10th–90th percentiles and RSI. " +
            f.signal +
            " at start."
          }
        >
          <rect
            x={x(origin)}
            width={right() - x(origin)}
            y="34"
            height="320"
            fill="#ffbb4a"
            opacity=".045"
          />
          <For each={[0, 0.25, 0.5, 0.75, 1]}>
            {(ratio) => {
              const v = () => bounds().min + ratio * bounds().span;
              return (
                <>
                  <line
                    x1={left()}
                    y1={y(v())}
                    x2={right()}
                    y2={y(v())}
                    stroke="#253141"
                  />
                  <text x={left() - 8} y={y(v()) + 4} text-anchor="end">
                    {v().toPrecision(width() < 500 ? 5 : 7)}
                  </text>
                </>
              );
            }}
          </For>
          <line
            x1={x(origin)}
            x2={x(origin)}
            y1="31"
            y2="355"
            stroke="#8797ae"
            stroke-dasharray="4 4"
          />
          <text
            x={x(origin)}
            y="21"
            text-anchor="middle"
            style={{ fill: signalColor, "font-weight": 700 }}
          >
            {f.signal?.toUpperCase()}
          </text>
          <polyline
            points={path(history(), start())}
            stroke="#69afff"
            stroke-width="2"
          />
          <polygon
            points={
              path(future("high"), origin) +
              " " +
              future("low")
                .map((v, i) => x(origin + i) + "," + y(v))
                .reverse()
                .join(" ")
            }
            fill="#ffba52"
            opacity=".18"
          />
          <For each={["low", "high", "median"] as const}>
            {(key) => (
              <polyline
                points={path(future(key), origin)}
                stroke={
                  key === "median"
                    ? "#ffc467"
                    : key === "low"
                      ? "#ff8985"
                      : "#60e6be"
                }
                stroke-dasharray={key === "median" ? "6 4" : "2 3"}
                stroke-width={key === "median" ? 2.4 : 1.3}
              />
            )}
          </For>
          <For each={steps}>
            {(s, i) => (
              <circle
                cx={x(origin + 1 + i())}
                cy={y(s.median)}
                r="3.5"
                fill="#ffc467"
              />
            )}
          </For>
          <Show when={actual().length}>
            <polyline
              points={path([f.start, ...actual()], origin)}
              stroke="#b89aff"
              stroke-width="2"
            />
            <For each={actual()}>
              {(p, i) => (
                <rect
                  x={x(origin + i() + 1) - 3}
                  y={y(p) - 3}
                  width="6"
                  height="6"
                  fill="#b89aff"
                />
              )}
            </For>
          </Show>
          <circle
            cx={x(origin)}
            cy={y(f.start)}
            r="5"
            fill={signalColor}
            stroke="#10151d"
            stroke-width="2"
          />
          <text x={left()} y="266">
            RSI (8)
          </text>
          <For each={[30, 70]}>
            {(v) => (
              <>
                <text text-anchor="end" x={left() - 8} y={ry(v) + 4}>
                  {v}
                </text>
                <line
                  x1={left()}
                  x2={right()}
                  y1={ry(v)}
                  y2={ry(v)}
                  stroke={v === 30 ? "#60e6be" : "#ff8985"}
                  opacity=".55"
                  stroke-dasharray="4 4"
                />
              </>
            )}
          </For>
          <polyline
            points={path(
              rsi.slice(Math.max(0, start() - 8)),
              Math.max(8, start()),
              ry,
            )}
            stroke="#69afff"
            stroke-width="1.7"
          />
          <circle cx={x(origin)} cy={ry(f.rsi!)} r="3" fill={signalColor} />
          <For
            each={
              width() > 570 && !full()
                ? [start(), Math.floor((start() + origin) / 2), origin, end]
                : [start(), origin, end]
            }
          >
            {(i) => (
              <text
                y="373"
                x={x(i)}
                text-anchor={
                  i === start() ? "start" : i === end ? "end" : "middle"
                }
              >
                {i === origin && x(end) - x(origin) < 60
                  ? ""
                  : label(i - origin)}
              </text>
            )}
          </For>
          <Show when={hover() !== undefined}>
            <line
              x1={x(last())}
              x2={x(last())}
              y1="35"
              y2="355"
              stroke="#a9b8c9"
              opacity=".65"
            />
            <circle cx={x(last())} cy={y(mark())} r="4" fill="white" />
          </Show>
        </svg>
        <input
          type="range"
          min={start()}
          max={end}
          step={1}
          value={last()}
          aria-label="Inspect chart sample"
          aria-valuetext={label(last() - origin) + " " + price(mark()) + " SOL"}
          style={{ left: left() + "px", width: right() - left() + "px" }}
          onInput={(e) => inspect(e.currentTarget.valueAsNumber)}
          onPointerMove={(e) => {
            if (e.pointerType === "mouse") {
              const rect = e.currentTarget.getBoundingClientRect();
              inspect(
                Math.max(
                  start(),
                  Math.min(
                    end,
                    Math.round(
                      start() +
                        ((end - start()) * (e.clientX - rect.left)) /
                          rect.width,
                    ),
                  ),
                ),
              );
            }
          }}
          onPointerLeave={(e) => {
            if (e.pointerType === "mouse") inspect(undefined);
          }}
        />
      </div>
      <div class="fc-readout">
        <strong>{label(last() - origin)}</strong>
        <Show
          when={step()}
          fallback={
            <span>
              Price {price(mark())} SOL · RSI{" "}
              {rsi[last() - 8]?.toFixed(1) ?? "—"}
            </span>
          }
        >
          {(s) => (
            <>
              <span>Median {price(s().median)}</span>
              <span>
                P10–P90 {price(s().low)} – {price(s().high)}
              </span>
              <Show when={actual()[last() - origin - 1]}>
                {(v) => <span>Observed {price(v())}</span>}
              </Show>
            </>
          )}
        </Show>
      </div>
      <Show when={f.outlook}>
        <details class="outlook">
          <summary>
            All forecast horizons ·{" "}
            {f.features?.length ? f.features.join(", ") : "prices only"}
          </summary>
          <div class="scroll">
            <table>
              <thead>
                <tr>
                  <th>Horizon</th>
                  <th>P10</th>
                  <th>Median</th>
                  <th>P90</th>
                  <th>Move</th>
                  <th>
                    Actual{" "}
                    <Help text="Observed only if the token kept a continuous price history. Missing observations remain blank." />
                  </th>
                </tr>
              </thead>
              <tbody>
                <For
                  each={
                    props.book.forecasts.find(
                      (o) => o.time === f.time && o.mint === f.mint,
                    )?.outlook ?? f.outlook
                  }
                >
                  {(s) => (
                    <tr>
                      <td>{label(s.horizon)}</td>
                      <td>{price(s.low)}</td>
                      <td>{price(s.median)}</td>
                      <td>{price(s.high)}</td>
                      <td class={tone(s.median - f.start)}>
                        {delta((s.median / f.start - 1) * 100)}%
                      </td>
                      <td>{s.actual ? price(s.actual) : "—"}</td>
                    </tr>
                  )}
                </For>
              </tbody>
            </table>
          </div>
        </details>
      </Show>
      <p>
        <b style={{ color: signalColor }}>{f.signal} at forecast start</b> ·{" "}
        {description}. {samples.length} samples
        {f.source === "pool" ? " including SOL pool history" : ""}.
      </p>
      <p>
        <b>
          Paper bot {props.book.auto ? "running" : "paused"} ·{" "}
          {props.book.rules.strategy}
        </b>{" "}
        · Opening the chart does not submit an order.{" "}
        {token()?.flags.length
          ? "New buys blocked by screening. "
          : market &&
              !token()?.discovery?.some(
                (s) => s === "Trending" || s === "Organic",
              )
            ? "Outside ranked discovery. "
            : ""}
        {describe[props.book.rules.strategy]} Automatic exits require the desk
        bot to be running.
      </p>
    </dialog>
  );
}
