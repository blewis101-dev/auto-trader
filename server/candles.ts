import { isAddress } from "@solana/kit";
import { z } from "zod";
import { wrapped } from "./market";
import type { Point, Token } from "../shared/model";

const relation = z.object({ data: z.object({ id: z.string() }) });
const pool = z.object({
  attributes: z.object({
    address: z.string().refine(isAddress),
    volume_usd: z.object({ h1: z.coerce.number() }),
  }),
  relationships: z.object({ base_token: relation, quote_token: relation }),
});
const bars = z.object({
  data: z.object({
    attributes: z.object({ ohlcv_list: z.array(z.array(z.number()).min(6)) }),
  }),
});
export let historyRetryAt = 0;
async function gecko(path: string) {
  if (Date.now() < historyRetryAt) throw Error("History provider cooling down");
  const response = await fetch(
    "https://api.geckoterminal.com/api/v2/networks/solana/" + path,
    { signal: AbortSignal.timeout(8000) },
  );
  if (response.status === 429) {
    const retry = response.headers.get("retry-after")?.trim() ?? "";
    const until = /^\d+$/.test(retry)
      ? Date.now() + Number(retry) * 1000
      : Date.parse(retry);
    historyRetryAt = Math.max(
      Date.now() + 60000,
      Number.isFinite(until) ? until : 0,
    );
  }
  if (!response.ok)
    throw Error("History provider returned HTTP " + response.status);
  return response.json();
}

// Query only SOL pairs. A USD close or an unrelated pool must never enter a SOL series.
export async function backfill(t: Token, local: Point[]) {
  const pools = z
    .object({ data: z.array(pool) })
    .parse(await gecko("tokens/" + t.mint + "/pools")).data;
  const pair = pools
    .filter(
      (p) =>
        p.relationships.base_token.data.id === "solana_" + t.mint &&
        p.relationships.quote_token.data.id === "solana_" + wrapped,
    )
    .sort((a, b) => b.attributes.volume_usd.h1 - a.attributes.volume_usd.h1)[0];
  if (!pair) throw Error("No direct SOL pool found.");
  const result = bars.parse(
    await gecko(
      "pools/" +
        pair.attributes.address +
        "/ohlcv/minute?aggregate=1&limit=120&currency=token&token=base&include_empty_intervals=true",
    ),
  );
  const closes = new Map(
    result.data.attributes.ohlcv_list
      .filter((row) => row[4] > 0)
      .map((row) => [row[0] * 1000 + 60000, { price: row[4], volume: row[5] }]),
  );
  // Anchor to the nearest minute before the first local sample. No interpolation across missing bars.
  const head = local[0];
  const boundary = Math.floor((head.time + 30000) / 60000) * 60000;
  const previous: number[] = [];
  let idle = 0;
  for (
    let time = boundary - 60000;
    closes.has(time) && previous.length < 120 - local.length;
    time -= 60000
  ) {
    const bar = closes.get(time)!;
    idle = bar.volume > 0 ? 0 : idle + 1;
    if (idle > 2) break;
    previous.push(bar.price);
  }
  if (!previous.length || Math.abs(previous[0] / head.value - 1) > 0.25)
    throw Error("No recent matching SOL candles.");
  return [...previous.reverse(), ...local.map((p) => p.value)];
}
