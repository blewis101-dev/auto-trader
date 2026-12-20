import { createSignal, onCleanup, Show } from "solid-js";
export function Help(props: { text: string }) {
  const [open, set] = createSignal(false);
  const [at, place] = createSignal({ x: 0, y: 0 });
  let el!: HTMLButtonElement;
  const show = () => {
    const rect = el.getBoundingClientRect();
    place({
      x: Math.max(10, Math.min(window.innerWidth - 282, rect.left - 110)),
      y: Math.max(
        12,
        rect.bottom + 140 > window.innerHeight
          ? rect.top - 132
          : rect.bottom + 9,
      ),
    });
    set(true);
  };
  return (
    <span class="tip-wrap">
      <button
        type="button"
        ref={el}
        class="tip"
        aria-label={props.text}
        onClick={show}
        onMouseEnter={show}
        onFocus={show}
        onMouseLeave={() => set(false)}
        onBlur={() => set(false)}
        onKeyDown={(e) => {
          if (e.key === "Escape") set(false);
        }}
      >
        ?
      </button>
      <Show when={open()}>
        <span
          role="tooltip"
          class="tooltip"
          style={{ left: at().x + "px", top: at().y + "px" }}
        >
          {props.text}
        </span>
      </Show>
    </span>
  );
}
export const hints = {
  size: "Maximum SOL per order. Actual size is capped by stop risk, remaining exposure, liquidity and cash.",
  maxPositions: "Maximum simultaneous open positions in each portfolio.",
  stop: "Exit if the sampled mark falls this percentage below cost. A quote may fill lower.",
  target:
    "Close remaining units at this gain. If enabled, the first partial sale occurs at half this target.",
  trail:
    "Exit after the marked position falls this percentage from its highest observed value.",
  slippageBps: "Output haircut per simulated swap. 100 basis points equals 1%.",
  feeLamports:
    "Minimum fee per fill. One SOL equals one billion lamports. Mainnet uses the higher of this and the priority estimate.",
  riskPct:
    "Budget for one stop loss as a percentage of equity, including modeled slippage. Actual losses may exceed it.",
  exposure:
    "Maximum share of equity committed to positions when sizing new orders.",
  dailyLoss:
    "Freeze entries if equity falls by this percentage from the first sample of the UTC day.",
  maxDrawdown:
    "Freeze new entries after this percentage loss from peak equity. Exits stay enabled while running.",
  lossStreak:
    "Block entries after this many consecutive losing round trips within the UTC day.",
  maxMinutes:
    "Exit at the first available observation after this holding period.",
  cooldown:
    "Minutes to wait after selling a token before another automatic entry.",
  partialPct:
    "Percentage of remaining units sold once at half target. Zero disables partial profit-taking.",
  breakEven:
    "After this gain, exit on a move back to cost. Zero disables. Costs may produce a net loss.",
  delayMs:
    "Extra simulated delay before requesting a desk quote. Comparison portfolios use the next scheduled sample for entry.",
  failurePct:
    "Deterministic synthetic order rejection rate in percent for execution stress experiments.",
};
