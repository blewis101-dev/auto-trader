# Orbit

Local, single-user Solana paper trading with SolidJS, strict TypeScript, Solana Kit, Jupiter, Chronos-2 and optional DeepAgent reviews. The app never needs a wallet or signing key.

## Start here

Use Node 22.21+ or a current Node 24 release. Run these commands from the repository root.

```sh
npm ci
npm run build
npm start
```

Open http://127.0.0.1:4173. For hot reload use `npm run dev` instead of building and starting. Run `npm run typecheck` for static diagnostics.

The synthetic market starts with 10 simulated SOL. Choose an eligible token and **Paper buy**, or click **Start bot** to enable entries and exits on the next sample. Select a position to sell it. The sliders button changes risk rules and resets the active book. Reset clears that book, including its history and settings. Pause disables automatic exits too.

## Mainnet prices, simulated fills

Choose **Solana mainnet** in the feed selector or run `npm start -- --mainnet`. No key is needed for public discovery. Requests are spaced 2.1 seconds apart without credentials. For higher limits, copy `.env.example` to `.env`, set a server-side [Jupiter API key](https://developers.jup.ag/portal), optionally set SOLANA_RPC_URL to a dedicated mainnet endpoint and restart. The two accounts have independent balances and histories. Switching pauses the previous account. Restart always pauses trading. Keep the server running for automatic decisions. Closing the tab alone does not stop the bot.

Paste a Solana mint under **Discovery → Load & pin** or pick a token and pin it in the detail panel. Up to 20 pinned mints are refreshed even if they leave the rankings. If RPC is unavailable, prices remain visible but unverified assets are blocked for new paper entries.

With the Python service running, click **Run Chronos-2** on the selected token. Manual requests can inspect screened assets without lifting trade restrictions. Below 15 local samples, the server requests consecutive one-minute closes from an active direct token/SOL pool on GeckoTerminal. Missing intervals, mismatched pairs and large price discontinuities are excluded. If there is insufficient history, keep the mint pinned on mainnet for 15 consecutive samples. The three forecast rows show 10th, 50th and 90th percentiles in SOL. When automation is active with the Chronos strategy, an eligible manual forecast may inform the next decision.

Jupiter Tokens v2 provides organic and trending candidates and refreshes held mints. [Solana Kit](https://www.solanakit.com/) reads confirmed mint data in batches. The screen blocks unknown or active authorities, unsupported extensions, high or missing concentration, low liquidity, low organic scores and conflicting normalized names, symbols or identical icon URLs in the current scan. This is a conservative filter. It can miss copies outside the scan and flag legitimate tokens sharing metadata. It does not establish safety or provenance.

The server requests [Jupiter Swap v2 orders](https://developers.jup.ag/docs/api-reference/swap/order) without a taker. It uses the returned raw output after a configurable slippage haircut and applies the fixed fee in lamports. It never signs or submits. Quotes already reflect route pricing. Latency is measured, with no model for inclusion, account rent, network contention or partial fills. Missing quotes reject the order. Failed refreshes skip automated decisions. Equity uses the latest SOL-denominated marks before liquidation costs. Stale positions can distort equity. Synthetic prices follow repeating curves with a simplified impact estimate assuming $150 per SOL and a 0.3% simulated swap fee. Synthetic returns have no predictive meaning.

## Forecasts

**Run Chronos-2** opens a chart for that specific forecast. Inspect prices with the pointer or arrow keys. The plot shows the input series, three predicted medians, a P10–P90 range, RSI(8), and subsequent observations as prices arrive. Reopen the latest 32 charts from Forecasts. Older records retain their summary. Records made before chart support have no saved input series.

The chart reproduces the original report signal at the starting sample. Buy requires RSI below 30 and a final median more than 1% above the starting mark. Sell requires RSI above 70 and a median more than 1% below it. Other combinations display Wait. The label alone never submits an order. **Start bot** enables automated paper entries and exits using the configured strategy described below. A manual forecast can inform an active Chronos strategy.

New automatic entries require current organic or trending membership. Pinned tokens and open positions outside the rankings remain visible for research and exit management. For SOL pool history, GeckoTerminal can carry the last close across a minute with no swaps. Orbit stops the lookback after two consecutive empty bars.

In a separate terminal with a Python 3.11 virtual environment active, run:

```sh
python -m pip install -r python/requirements.txt
python python/server.py
```

First startup downloads autogluon/chronos-2-small on CPU. The local service listens on port 8000. Automatic forecasts use the first eligible candidate with 15 consecutive local samples. Each forecast targets three steps ahead. Market sampling targets 60 seconds and synthetic sampling targets five seconds. Gaps over 1.5 intervals restart the window. Direction accuracy compares the forecast median and the observed third subsequent price to the same starting mark. Missing outcomes are excluded. Forecasts retain the most recent 1,000 records. The Python demonstration script uses artificial history.

Momentum enters on a 2–15% move over five minutes or five synthetic steps. Chronos mode requires the preceding forecast to exceed the current price by 2% with the lower quantile above the configured stop. Neither rule has been validated for profitability. At most one new position opens per tick. All positions use the active stop, target and trailing rules while automation runs. Trigger levels are evaluated on samples and can be crossed between observations. Rules are experimental defaults.

## Optional DeepAgent

Set OPENAI_API_KEY and optionally AGENT_MODEL in .env. An explicit review sends the selected market snapshot, price history, risk settings and forecast to the configured model. Reviews can incur model charges. The agent has no trading tool. There is no social data provider.

## Storage and development

The Node process binds to loopback only. Run one instance per working directory. The server atomically replaces .paper/accounts.json on updates. Trade fills are retained, the UI shows the latest 200, and equity retains 10,000 samples. Back up this file with the server stopped. This is a local research tool with no multi-user isolation.

- shared/model.ts defines commands, validation and mark-to-market functions.
- server/market.ts contains market adapters and quote logic.
- server/engine.ts manages strategy, position limits and fill accounting.
- server/analysis.ts integrates Chronos and DeepAgent.
- server/index.ts serializes trading commands, persists books and streams snapshots.
- src contains the reactive Solid dashboard. Vite builds only the browser bundle.

The original [Solid AI Trader snapshot](https://github.com/solanacryptodev/solid-ai-trader/tree/068461206b9c9aa9d2c99a9c94648cfe10f5c34d) contains the earlier plans and SolidStart prototype. This version replaces the template routes, disconnected scanner services, mock metrics and social pipeline. Historical replay, audited execution modeling and walk-forward strategy evaluation remain future work.
