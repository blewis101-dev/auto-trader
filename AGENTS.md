# Orbit development notes

Use the architecture and setup described in README.md. Keep quote-only market adapters in server/market.ts, application rules in server/engine.ts, and data contracts in shared/model.ts. Keep provider credentials server-side. Distinguish synthetic and market observations throughout. Agent output is advisory and cannot authorize a fill.
