// Run in a dedicated Node process with node --import tsx tests/arena-review.mjs.
// No live provider, user configuration or checkpoint is required.
import assert from "node:assert/strict";
delete process.env.OPENROUTER_API_KEY;
delete process.env.OPENAI_API_KEY;
let calls = 0;
let reject = false;
globalThis.fetch = async (url, options) => {
  const req = url instanceof Request ? url : new Request(url, options);
  assert.equal(new URL(req.url).hostname, "openrouter.ai");
  const body = await req.json();
  calls++;
  const rank = JSON.stringify(body.messages).includes("Rank the remaining");
  const content = reject
    ? "unexpected"
    : JSON.stringify(
        rank ? { pick: 1, reason: "Accepted" } : { veto: [], reason: "Pass" },
      );
  return Response.json({
    id: "sample",
    object: "chat.completion",
    created: 1234,
    model: "openai/gpt-4.1-mini",
    choices: [
      {
        index: 0,
        finish_reason: "stop",
        message: { role: "assistant", content },
      },
    ],
    usage: { prompt_tokens: 17, completion_tokens: 10, total_tokens: 27 },
  });
};
const { openBook } = await import("../server/engine.ts");
const { createArena, advance, upgradeArena } =
  await import("../server/strategy.ts");
const { reviewWindow, canReview } = await import("../server/agents.ts");
const b = openBook("market");
b.arena = createArena(10, b.rules, 1);
b.arena.enabled = true;
const a = b.arena;
const ai = a.bots.find((t) => t.strategy === "AI-assisted");
const t = {
  mint: "example",
  price: 1,
  symbol: "XYZ",
  organic: 80,
  liquidity: 900000,
  decimals: 6,
  flags: [],
  discovery: ["Organic"],
  seen: 60000,
  change: 3,
  pressure: 0.7,
  acceleration: 2,
};
const f = {
  mint: t.mint,
  time: 0,
  start: 1,
  median: 1.08,
  low: 0.99,
  high: 1.12,
};
const frame = {
  tokens: [t],
  time: t.seen,
  forecasts: [f],
  mode: "market",
  cadence: 60000,
  ai: reviewWindow(b, t.seen, false),
};
advance(a, frame);
assert(!ai.pending);
assert(!canReview());
assert.equal(calls, 0);
const old = structuredClone(a);
old.bots.splice(7);
upgradeArena(old);
upgradeArena(old);
assert.equal(old.bots.length, 10);
assert.deepEqual(old.bots.slice(0, 7), a.bots.slice(0, 7));
process.env.OPENROUTER_API_KEY = "simulated-only";
const { panel } = await import("../server/agents.ts?mock=true");
await Promise.all([import("deepagents"), import("@langchain/openai")]);
const now = Date.now();
frame.time = now;
t.seen = now;
frame.ai = { status: "Ready" };
advance(a, frame);
assert(ai.pending);
const shortlist = ai.shortlist;
const ad = await panel(b, frame, shortlist, AbortSignal.timeout(25000));
assert.equal(ad.incomplete, false);
assert.equal(ad.selected, t.mint);
assert.equal(calls, 5);
const copy = structuredClone(a);
frame.time = t.seen = now + 60000;
frame.ai = { status: "Review cooldown", advisory: ad };
advance(a, frame);
assert.equal(ai.positions.length, 1);
frame.ai.advisory = { ...ad, completed: now + 60001 };
advance(copy, frame);
assert.equal(
  copy.bots.find((t) => t.strategy === "AI-assisted").positions.length,
  0,
);

assert.equal(copy.bots.find((t) => t.strategy === "AI-assisted").skipped, 1);
reject = true;
const invalid = await panel(b, frame, shortlist, AbortSignal.timeout(20000));
assert(!invalid.selected);
assert.equal(invalid.incomplete, true);
console.log(
  "Checked disabled, migration, shortlist, timely, late and malformed replies",
);
