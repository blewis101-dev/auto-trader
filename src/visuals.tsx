import { For, createMemo, createUniqueId } from "solid-js";
import type { Point } from "../shared/model";

export const num = (n: number, d = 4) =>
  n.toLocaleString("en-US", {
    minimumFractionDigits: d,
    maximumFractionDigits: d,
  });
export const delta = (n: number, d = 2) => (n > 0 ? "+" : "") + num(n, d);
export const tone = (n: number) => (n < 0 ? "down" : n > 0 ? "up" : "");
export const price = (n: number) => n.toPrecision(5);
export const clock = (n: number) => new Date(n).toLocaleTimeString("en-GB");
export const usd = (n: number) =>
  "$" +
  Intl.NumberFormat("en", {
    notation: "compact",
    maximumFractionDigits: 1,
  }).format(n);

export function Line(props: { data: Point[]; mini?: boolean }) {
  const id = createUniqueId();
  const series = createMemo(() => {
    const values = props.data.map((p) => p.value);
    const min = Math.min(...values),
      max = Math.max(...values);
    return values
      .map((v, i) =>
        [
          (i * 600) / Math.max(1, values.length - 1),
          max === min ? 65 : 118 - (106 * (v - min)) / (max - min),
        ].join(","),
      )
      .join(" ");
  });
  const color = () =>
    props.data.length > 1 && props.data.at(-1)!.value < props.data[0].value
      ? "#ff817c"
      : "#5ce4bd";
  return (
    <svg
      class={props.mini ? "mini" : "line"}
      viewBox="0 0 600 130"
      preserveAspectRatio="none"
      aria-label="Sampled values over time"
    >
      <defs>
        <linearGradient id={id} x1="0" y1="0" x2="0" y2="1">
          <stop stop-color={color()} stop-opacity=".22" />
          <stop offset="1" stop-color={color()} stop-opacity="0" />
        </linearGradient>
      </defs>
      {!props.mini && (
        <For each={[16, 65, 114]}>
          {(y) => (
            <path
              d={"M0 " + y + "h600"}
              stroke="#293340"
              stroke-dasharray="4 5"
            />
          )}
        </For>
      )}
      {props.data.length > 1 && (
        <>
          <polygon
            fill={"url(#" + id + ")"}
            points={"0,130 " + series() + " 600,130"}
          />
          <polyline
            points={series()}
            stroke={color()}
            stroke-width={props.mini ? 1.5 : 2}
            stroke-linejoin="round"
            vector-effect="non-scaling-stroke"
            fill="none"
          />
        </>
      )}
    </svg>
  );
}
export function Coin(props: { symbol: string }) {
  return (
    <span
      class="coin"
      style={{
        "--h": String(
          (props.symbol.charCodeAt(0) * 33 + props.symbol.length * 79) % 360,
        ),
      }}
    >
      {props.symbol.slice(0, 2)}
    </span>
  );
}
