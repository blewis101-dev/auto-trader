import { For, createSignal } from "solid-js";
import { settings, type Rules, type Command } from "../shared/model";
const fields: Record<Exclude<keyof Rules, "strategy">, string> = {
  size: "Order size · SOL",
  maxPositions: "Max positions",
  stop: "Stop loss · %",
  target: "Take profit · %",
  trail: "Trailing stop · %",
  slippageBps: "Slippage · bps",
  feeLamports: "Fee · lamports",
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
            Strategy
            <select
              value={draft().strategy}
              onChange={(e) =>
                set({
                  ...draft(),
                  strategy: e.currentTarget.value as Rules["strategy"],
                })
              }
            >
              <option>Momentum</option>
              <option>Chronos</option>
            </select>
          </label>
          <For each={Object.keys(fields) as (keyof typeof fields)[]}>
            {(key) => (
              <label>
                {fields[key]}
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
          Automatic exits run only while automation is on. Changes apply to
          existing positions.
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
              "Erase all trades, positions and settings in this account?",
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
