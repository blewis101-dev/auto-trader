# Interpreting Orbit

## Data collection

Mainnet discovery targets one sample per minute. A scan combines the top 30 organic, top 30 trending and up to 12 recent priced listings. Graduated labels use the graduation timestamp when present. Recent listings are ordered by first pool creation. Solana Kit reads confirmed mint accounts in batches. Held, pinned and up to 60 recently ranked mints are explicitly requested, with a six-hour priority window. Losing coverage can still interrupt a series. Synthetic sampling uses five-second steps.

The mainnet desk targets position quotes every five seconds and priority watch marks every 15 seconds. These checks update marks without adding synthetic candles. Solana subscriptions can accelerate the next check on a pool event. The first pool may not be the active venue. Timing is approximate, especially with keyless rate limits. Delayed and failed calls are visible on Health. A sampled stop can miss intraperiod moves entirely.

## Eligibility and identity

- Eligible requires no flags and current organic or trending membership on mainnet.
- Observation covers lower activity, liquidity or off-list mints. A manually loaded, unflagged token may be bought manually while outside the rankings.
- Restricted covers insufficient verification, concentration, possible copycats and extensions that need inspection.
- Rejected includes active authorities, Jupiter warnings and selected high-risk extensions.

Screening checks a $50,000 liquidity floor, organic score of 55 and top-holder concentration of at most 45%. These are experimental thresholds. A missing measurement can block an entry. Token metadata and metadata pointers are accepted as extension types. This says nothing about metadata truthfulness.

The active registry compares normalized names and tickers, shared image URLs, token creators and pool chronology. Artwork comparison fetches a bounded number of images from the Jupiter CDN and compares 64-bit difference hashes with a maximum of four changed bits. Results enter later scans. Other image hosts, unavailable images and low-information icons may lack a fingerprint. Similarity does not prove impersonation and a first pool date does not establish origin. Creator reuse is informational. Use the complete mint address.

## Strategies and controls

All ten portfolios have the same starting balance and limits. They use observations in timestamp order. Compare only overlapping periods when portfolios joined at different times.

| Strategy | Entry condition |
| --- | --- |
| Momentum | 2–15% five-minute move or synthetic five-step equivalent |
| Chronos | Prior forecast median exceeds current price by 2% and its lower bound exceeds the stop threshold |
| Chronos + RSI | RSI(8) below 30 and median gain above 1% from forecast origin. An RSI above 70 with median loss beyond 1% can also trigger exit |
| Second pump | Surge of 8% followed by 5% pullback, quiet four-sample base, liquidity retention, renewed volume and buy pressure, then a break above the base |
| Chronos + Volume | Chronos with at least 1.15 times the earlier rolling volume |
| Combined | Chronos and volume with at least 55% buy pressure plus momentum or a breakout |
| Control | Lexicographically first eligible mint with no price signal |
| Quantitative | Fresh forecast, lower bound within stop, upside above estimated round-trip costs and score at least 55 |
| AI-assisted | Quantitative shortlist plus timely specialist review on mainnet |
| Adaptive | Regime-dependent selection among the original signal rules, with score-based ordering |

Quantitative assigns 30 points to projected upside after estimated costs (full points at 5%), 15 to distance from the downside limit, 15 to historical directional accuracy, 10 each to liquidity ($500k), organic score (100), buying pressure (100%) and volume ratio (2×). Contributions are capped. Direction uses up to 30 previously resolved automatic forecasts per mint plus two prior successes and two misses. Older frames without this history start neutral. The cost estimate uses the order cap, two swap fees, slippage, depth impact and fixed fees. It is a filter, not a fill quote or calibrated probability.

Adaptive skips entries below 30% positive breadth among screened ranked tokens. With fewer than three tokens it uses the mixed regime. Mean short-window volatility at least 3% selects speculative conditions. Otherwise at least 60% positive breadth selects rising conditions. Rising compares Momentum, Combined and Chronos + Volume. Speculative substitutes Second pump for Momentum. Mixed compares Chronos, Chronos + RSI and Second pump. Ranking uses the sum of each original portfolio's last 20 realized SOL outcomes divided by the number of closes plus five, before the current frame. List order breaks ties. The chosen rule drives entries. Common portfolio exits still apply.

AI-assisted queues up to three qualifying candidates. Four DeepAgent specialists assess regime, identity, forecast and risk in parallel. Any veto removes the candidate. A ranking specialist can select one survivor or abstain. Intelligence offers a separate post-trade specialist on demand. Reviews run outside the scan and must match the queued sample, arrive by the next decision and pass ordinary execution checks. Unavailable, malformed and late responses cannot substitute a local pick. Disabling reviews leaves exit logic active. Replay only uses recorded review windows and responses, makes no API calls and cannot reconstruct unreviewed alternatives. Review cooldowns and API availability change the opportunity set. Portfolio returns exclude provider charges.

The desk takes at most one new entry per scan. Orders use a quote-only Jupiter request without a taker. The estimated fee is the higher of the configured floor and 5,000 lamports plus a priority estimate using the 75th percentile of recent fees and an assumed 250,000 compute units. Quotes can fail. Synthetic desk fills use a simplified reserve curve and assumed $150 SOL. Simulation does not reproduce inclusion, rent, MEV, exact token fees or partial on-chain execution.

Arena and Replay share the same deterministic paper simulator. Entries queue for the next observation, subject to fresh eligibility. Exits use sampled marks, a simplified liquidity curve, a 0.3% assumed swap fee, slippage and the configured fixed fee. The cost multiplier stresses these assumptions. These fills can differ from desk quotes. Missing marks freeze entries and carry the prior portfolio valuation forward. Compare strategies within the same run, especially for highly illiquid assets.

Position size is the smallest of the configured order cap, stop-risk budget, available exposure, cash and 0.5% of reported depth. A loss can exceed the stop-risk budget. With partial sales enabled, the first sale occurs at half target. The remaining units retain their proportional cost basis. Stop, trailing stop, break-even, maximum age and liquidity deterioration are evaluated while running. Daily loss, drawdown and loss streak checks restrict entries. They do not liquidate the portfolio. Peak drawdown can remain binding even after a daily reset.

## Inference and evaluation

Pool history checks run one at a time. A rate limit pauses new history requests for at least one minute and respects a longer Retry-After interval. Live collection and inference on complete inputs continue.

### Reading the Arena counters

Click a Skips or Fails count in Arena or Replay. Each strategy retains counts by reason and the most recent example per reason. Earlier checkpoints contain totals only. A skipped cycle records one primary reason. Portfolio risk and position limits take priority, then the most common blocker at the furthest stage reached (screening, ranking, position and cooldown, forecast availability, strategy conditions). Ties use alphabetical order. Failures count each simulated execution rejection or queued buy that fails revalidation. A missing open position mark freezes the entry cycle. Pending entries cancelled by pause, expiry or a portfolio halt do not count as execution failures.

The scheduler prioritizes age since last inference, desk and active Arena holdings, pinned assets, ranking, breakouts and organic score. Each mainnet scan starts up to four sequential batches with an 85% scan-time cutoff for starting work. Synthetic scans use one batch. Each mint needs 15 continuous observations and retains at most 120. A manual request can refresh an automatic result for the same sample. Only the newest result for that mint and sample is kept.

Complete series run first. With capacity left, up to two warming mainnet mints per scan (ranked, held or pinned) can use the same GeckoTerminal token/SOL history as manual requests. The in-memory prefix belongs to one uninterrupted series. Automatic retries wait five minutes on that series. At most two consecutive empty bars can carry forward a prior close. Missing or incompatible prices leave the mint warming. Pool data only supplies model inputs, never observed outcomes. At 15 live samples the model switches to live inputs alone. Observations are modeled at regular intervals even if the server clock introduces jitter.

Activity counts describe forecast coverage on the latest scan, including held or pinned mints that may fail entry screens. The Arena considers the previous sample's forecast only if it arrived by the decision. Performance compares thresholds on retained automatic forecasts with RSI and a next observation. The median filters use the current Arena stop (or desk stop if no Arena exists). RSI filters use movement relative to the forecast origin. Direction and signed moves use the next observation through step three. These overlapping observations do not measure executable returns. Compare automatic pool and live-only cohorts separately in the horizon table.

The Python service processes several independent series per call without cross-learning. Optional covariates include rolling volume, price change magnitude, volume acceleration, buyers, pressure, liquidity, holders, RSI and SOL reference price. Only complete features shared by the entire batch enter the model. These are past measurements. Additional features can degrade results.

Each run stores 1, 3, 5, 15, 30 and 60-step predictions and the first three quantile paths. The chart's Buy, Sell and Wait are the RSI confluence rules at the three-step origin. The other strategies have separate decision criteria. No percentile is a guarantee. Metrics use matched observations from the same uninterrupted series.

Replay consumes archived market frames and only forecasts available by the decision timestamp. It does not rerun Chronos on future data. Choose a recent window, optionally skip an initial segment and start with fresh portfolios. The retained features can refer to earlier observations. The skip setting is a holdout boundary, not automatic training. This cannot reconstruct pre-installation performance or repair missing observations.

Review net results, round-trip count, drawdown, fees, profit factor and unresolved outcomes together. Risk ratio is unannualized sampled mean return divided by its standard deviation. The control strategy can also lose money. Repeated tuning on the same interval invalidates a holdout. Compare across separate time periods, feeds and conditions before drawing conclusions.
