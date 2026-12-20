import { For, createSignal } from "solid-js";
import {
  settings,
  strategies,
  type Rules,
  type Command,
} from "../shared/model";
import { Help, hints } from "./help";
import { describe } from "../shared/research";
const fields: Record<Exclude<keyof Rules, "strategy">, string> = {
  size: "Order size · SOL",
  maxPositions: "Max positions",
  stop: "Stop loss · %",
  target: "Take profit · %",
  trail: "Trailing stop · %",
  slippageBps: "Slippage · bps",
  feeLamports: "Fee · lamports",
  riskPct: "Risk per entry · %",
  exposure: "Exposure cap · %",
  dailyLoss: "Daily loss · %",
  maxDrawdown: "Drawdown limit · %",
  lossStreak: "Loss streak",
  maxMinutes: "Hold limit · min",
  cooldown: "Cooldown · min",
  partialPct: "Partial sale · %",
  breakEven: "Break-even trigger · %",
  delayMs: "Quote delay · ms",
  failurePct: "Failure rate · %",
};
export function Settings(props: {
  rules: Rules;
  send: (c: Command) => Promise<boolean>;
  close: () => void;
}) {
  const [draft, set] = createSignal({ ...props.rules });
  const [initial, seed] = createSignal(10);
  const [error, setError] = createSignal("");
  return (
    <dialog
      ref={(el) => queueMicrotask(() => el.showModal())}
      onClose={props.close}
    >
      <header>
        <h2>Trading rules</h2>
        <button onClick={props.close}>Close</button>
      </header>
      <p class="down" role="alert">
        {error()}
      </p>
      <form
        onSubmit={async (e) => {
          e.preventDefault();
          const parsed = settings.safeParse(draft());
          if (!parsed.success) {
            const issue = parsed.error.issues[0];
            setError(issue.path.join(" ") + " — " + issue.message);
            return;
          }
          if (await props.send({ type: "rules", rules: parsed.data }))
            props.close();
          else setError("Could not save. Check connection and retry.");
        }}
      >
        <div class="fields">
          <label>
            Strategy <Help text={describe[draft().strategy]} />
            <select
              value={draft().strategy}
              onChange={(e) =>
                set({
                  ...draft(),
                  strategy: e.currentTarget.value as Rules["strategy"],
                })
              }
            >
              <For each={strategies}>
                {(s) => <option selected={draft().strategy === s}>{s}</option>}
              </For>
            </select>
          </label>
          <For each={Object.keys(fields) as (keyof typeof fields)[]}>
            {(key) => (
              <label>
                {fields[key]} <Help text={hints[key]} />
                <input
                  type="number"
                  required
                  min="0"
                  step="any"
                  value={draft()[key]}
                  onInput={(e) =>
                    set({ ...draft(), [key]: e.currentTarget.valueAsNumber })
                  }
                />
              </label>
            )}
          </For>
        </div>
        <p>
          {describe[draft().strategy]} Desk rule changes apply to existing
          positions. Restart the Arena to use these rules for a new comparison.
        </p>
        <button class="primary">Save rules</button>
      </form>
      <hr />
      <label>
        Starting balance · SOL
        <input
          type="number"
          min=".01"
          max="10000"
          step=".01"
          value={initial()}
          onInput={(e) => seed(e.currentTarget.valueAsNumber)}
        />
      </label>
      <button
        class="danger"
        onClick={async () => {
          if (
            confirm(
              "Start a fresh desk and Arena in this mode? Current positions, trade history and settings will be cleared. Archived research frames remain available.",
            ) &&
            (await props.send({ type: "reset", sol: initial() }))
          )
            props.close();
        }}
      >
        Reset this account
      </button>
    </dialog>
  );
}
