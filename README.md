# Orbit

Local Solana paper trading and strategy research with SolidJS, strict TypeScript, Solana Kit, MongoDB, Chronos-2 and optional DeepAgent reports. No signer, wallet secret, order submission or real funds are needed.

## Start locally

Use Node 22.21+ or Node 24. Run from the checkout root. Copy .env.example to .env if you want to configure providers. Keep .env private.

```sh
npm ci
npm run build
npm start -- --mainnet
```

Open http://127.0.0.1:4173. For hot reload run `npm run dev`. Run `npm run typecheck` for static diagnostics. Start just one server in a work directory. The service binds to loopback. Keep the terminal running. Closing a tab does not stop a running paper strategy.

In a separate terminal, activate a Python virtual environment and run

```sh
python -m pip install -r python/requirements.txt
python python/server.py
```

The Python service downloads autogluon/chronos-2-small on first use and loads it on CPU. Node uses the /batch endpoint on port 8000. Restart both services after upgrading from the original single-forecast implementation.

## Long research runs

After installing both sets of dependencies and building once, use `npm run monitor` to launch both services from a single terminal. Set ORBIT_PYTHON to a Python executable if necessary. The launcher prefers the checkout's .venv, then py on Windows or python3 elsewhere. It skips occupied ports and retries a local service that exits with increasing delays up to 60 seconds. It does not restart a hung process. Keep the terminal open. Ctrl+C stops the supervised services. It does not install a Windows startup entry. After a reboot, run the launcher manually. For just the Node process use `npm start`.

The last active feed is remembered. An enabled Arena resumes with its balances, risk rules, run start, open positions and cycle count. Upgrades append missing portfolios with the original starting balance and a separate join time. Paused runs stay paused. Desk automation always starts off. Unfilled Arena entries are cleared. Recovery waits for new observations and never fabricates fills for offline time. Stops can be missed and holding limits include downtime. Long gaps interrupt the model window. Review the recovery time on Arena and the oldest and newest observations on Health.

## A first research run

1. Choose Synthetic market to learn the controls, or Solana mainnet for Jupiter observations. These accounts are separate. Synthetic prices use periodic functions and can't establish a trading advantage.
2. In Discovery, select a row or paste a mint and choose Load & pin. Pinning keeps up to 20 mints in the refresh set. Watchtower shows stages, screening and identity notes. Select a mint there to return to the desk.
3. Chronos-2 runs automatically on each scan, even with the desk bot off. Expand the activity bar to inspect current coverage, per-mint sample counts and the latest automatic reports. Compare thresholds under Performance. Run Chronos-2 requests a single report for the selected token. It submits no order. When the active strategy uses forecasts, the result may influence a later paper decision. Reopen the latest 32 charts in Forecasts. Older records have summaries.
4. Start bot activates the desk strategy including automatic exits. Manual positions also use exit rules while automation runs. Journal displays reasons for skipped entries and the status of simulated executions.
5. Arena → Start Arena runs ten independent portfolios. Quantitative and Adaptive run locally. AI-assisted requires OpenRouter and mainnet observations. The three comparisons are Arena-only. New run replaces the comparison. Pause all stops both systems, including automated exits. Switching feed pauses both. Restarting only resumes an Arena that was running.
6. Performance shows forecast errors and coverage. Replay reruns the comparison on saved observations. Health reports elapsed times, last successful task times, model CPU milliseconds and errors. Question marks reveal explanations on hover or focus.
7. Record a hypothesis and freeze settings before evaluating a later period. Repeat at higher costs and in different market conditions. Use resolved count, missing outcomes, drawdown and net returns together. An impressive backtest alone is not evidence of future profitability.

## Storage and migration

Without MONGODB_URI the server loads existing .paper/accounts.json on first use, keeps it untouched, and persists independent active books under .paper/checkpoints. Each compressed frame is staged before the book is saved. Startup finishes a pending frame if its timestamp matches the committed book. Local observations expire by age as new frames arrive, with no count cap. Retention defaults to 45 days (about 64,800 mainnet samples at one per minute). Allow several GB of free space. Replay streams observations in order in bounded batches. Select All frames to include the retained history up to one million frames per replay. Back up the entire .paper directory with the server stopped before moving the checkout. The Git repository and ZIP exclude private research data.

### Switch to MongoDB

1. Use a dedicated database such as orbit and a database user with read/write access to it, including index creation. For Atlas, allow the computer's network address in the project network settings.
2. Stop Orbit. Set MONGODB_URI to the full driver connection string in your local .env. Set MONGODB_DB to the database name and RESEARCH_RETENTION_DAYS to 1–365. Never paste credentials in chat, source files or UI screenshots.
3. Restart Orbit and check Health for MongoDB and the selected database. The first connection to a database without an account imports the corresponding local checkpoint and retained replay frames. An existing MongoDB account takes precedence. This is a one-time import, not two-way sync. Disconnecting returns to the separate local files.
4. If configured storage cannot load, startup fails. A checkpoint failure pauses automation. Archive writes follow checkpoints asynchronously. Inspect Health for failures. Use one Orbit instance per database. Back up MongoDB separately.

Accounts are compressed recovery snapshots, one per feed. Preferences retain the selected feed. Frames contain timestamped token snapshots, eligibility and the predictions available for that decision. Forecasts store sampled horizons and observed outcomes. Separate collections contain equity, decisions, reviews, registry and fills. TTL indexes on frames, forecasts, decisions, reviews and equity use expiresAt, default 45 days from observation. Changing retention affects newly written records. MongoDB removes expired records asynchronously. Accounts, fills and registry have no TTL. Account summaries and histories in checkpoints are independent of archive expiry. Resetting the desk does not purge archives.

The rolling registry covers up to 3,000 recently seen mints over seven days for active screening. The dashboard retains up to 1,000 recent forecasts, 250 decision entries and 50 reports per account. Fills grow with trading activity. Checkpoints have a size guard before MongoDB's document limit. Back up and archive long experiments before resetting.

## Providers

- JUPITER_API_KEY is optional for public discovery. Requests are spaced by 2.1 seconds without a key and 1.05 seconds with a key. A quote endpoint may still require credentials. Failed quotes reject the simulated order.
- SOLANA_RPC_URL selects the confirmed mainnet RPC. SOLANA_WS_URL optionally enables first-pool account notifications for desk holdings to bring forward price polls. Notifications are hints. Polling remains active.
- CHRONOS_BATCH_SIZE sets 1–12 mints per model batch, default 4. CHRONOS_FEATURES=true adds past covariates when available across the batch. Start with the price-only baseline. CHRONOS_SERVICE_URL overrides the local model URL.
- OPENROUTER_API_KEY enables paid DeepAgent reviews. Add it privately to the ignored .env file. Orbit reloads the OpenRouter fields when you save. Leave the value empty to skip all automatic shortlist reviews. OPENROUTER_MODEL defaults to openai/gpt-4.1-mini. OPENROUTER_REVIEW_SECONDS defaults to 300 (60–86,400). A running mainnet Arena may start sending selected market metrics and simulated position counts immediately after configuration. Budget for up to five specialist invocations per shortlist. The activity count excludes separate reports. Check [OpenRouter usage](https://openrouter.ai/activity) for actual charges.
- Intelligence provides daily, post-trade and strategy summaries. These requests include selected research and simulated trade data. OpenRouter takes precedence. An existing OPENAI_API_KEY and AGENT_MODEL remain usable for reports and manual research only. DAILY_AGENT_REVIEW=true enables scheduled daily reports. No agent has trading tools. Never put a key into the example file or a browser field.

## Research methodology

See [METHODS.md](METHODS.md) for the exact strategies, signal timing, screening assumptions, cost model and limitations. See [the original project](https://github.com/solanacryptodev/solid-ai-trader/tree/068461206b9c9aa9d2c99a9c94648cfe10f5c34d) for the earlier prototype.
