import { address, createSolanaRpc, isAddress } from "@solana/kit";
import { z } from "zod";
import { setTimeout as delay } from "node:timers/promises";
import { SOL, type Book, type Token } from "../shared/model";

export const wrapped = address("So11111111111111111111111111111111111111112");
const rpc = createSolanaRpc(
  process.env.SOLANA_RPC_URL || "https://api.mainnet-beta.solana.com",
);
const asset = z.object({
  id: z.string().refine(isAddress),
  symbol: z.string().min(1),
  name: z.string(),
  decimals: z.int().min(0).max(18),
  usdPrice: z.number().positive(),
  liquidity: z.number().nullish(),
  organicScore: z.number().nullish(),
  icon: z.string().nullish(),
  firstPool: z
    .object({ createdAt: z.string(), id: z.string().optional() })
    .nullish(),
  holderCount: z.number().nullish(),
  dev: z.string().nullish(),
  graduatedAt: z.string().nullish(),
  stats5m: z
    .object({
      buyVolume: z.number().nullish(),
      sellVolume: z.number().nullish(),
      numOrganicBuyers: z.number().nullish(),
      priceChange: z.number().nullish(),
    })
    .nullish(),
  audit: z
    .object({
      topHoldersPercentage: z.number().nullish(),
      isSus: z.boolean().nullish(),
    })
    .nullish(),
});
let nextRequest = 0;
async function jupiter(path: string) {
  const key = process.env.JUPITER_API_KEY;
  const slot = Math.max(Date.now(), nextRequest);
  nextRequest = slot + (key ? 1050 : 2100);
  await delay(Math.max(0, slot - Date.now()));
  const res = await fetch("https://api.jup.ag/" + path, {
    headers: key ? { "x-api-key": key } : {},
    signal: AbortSignal.timeout(6500),
  });
  if (!res.ok) throw Error("Jupiter HTTP " + res.status);
  return res.json();
}
async function list(path: string) {
  const rows = z.array(z.unknown()).parse(await jupiter("tokens/v2/" + path));
  return rows.flatMap((row) => {
    const result = asset.safeParse(row);
    return result.success ? [result.data] : [];
  });
}
const normalize = (s: string) =>
  s
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "");
function screen(tokens: Token[]) {
  for (const t of tokens) {
    if (t.liquidity < 50000) t.flags.push("Liquidity under $50k");
    if (t.organic < 55) t.flags.push("Organic score below 55 or missing");
    if (!normalize(t.symbol)) t.flags.push("Unrecognized symbol");
    const twin = tokens.find(
      (o) =>
        o.mint !== t.mint &&
        (normalize(t.symbol) === normalize(o.symbol) ||
          (normalize(t.name) && normalize(t.name) === normalize(o.name)) ||
          (t.icon && o.icon === t.icon)),
    );
    if (twin)
      t.flags.push("Shared identity with " + twin.mint.slice(0, 8) + "…");
  }
  return tokens;
}

export async function discover(b: Book, single?: string) {
  const known = single
    ? [wrapped, address(single)]
    : [
        ...new Set([
          wrapped,
          ...b.positions.map((p) => address(p.mint)),
          ...(b.watched ?? []).map((m) => address(m)),
          ...(b.arena?.bots.flatMap((a) =>
            a.positions.map((p) => address(p.mint)),
          ) ?? []),
          ...Object.values(b.registry ?? {})
            .filter((o) => o.lastRank > Date.now() - 6 * 3600000)
            .sort((a, b) => b.lastRank - a.lastRank)
            .sort(
              (a, c) =>
                Number(c.lastRank < b.updated) - Number(a.lastRank < b.updated),
            )
            .slice(0, 60)
            .map((o) => address(o.mint)),
        ]),
      ];
  b.warnings = [];
  const feed = async (path: string) =>
    list(path).catch(() => {
      b.warnings!.push(path.split("/")[0] + " unavailable");
      return [];
    });
  const [held, organic, trending, recent] = await Promise.all([
    Promise.all(
      Array.from({ length: Math.ceil(known.length / 50) }, (_, i) =>
        list("search?query=" + known.slice(i * 50, i * 50 + 50).join(",")),
      ),
    ).then((a) => a.flat()),
    single ? [] : feed("toporganicscore/5m?limit=30"),
    single ? [] : feed("toptrending/5m?limit=30"),
    single ? [] : feed("recent").then((rows) => rows.slice(0, 12)),
  ]);
  const sol = held.find((a) => a.id === wrapped)?.usdPrice;
  if (!sol) throw Error("Missing SOL price");
  const rows = [
    ...new Map(
      [...organic, ...trending, ...recent, ...held].map((r) => [r.id, r]),
    ).values(),
  ].filter((r) => r.id !== wrapped && (!single || r.id === single));
  if (single && !rows.length)
    throw Error("No Jupiter price for this exact mainnet mint.");
  if (!rows.length) throw Error("No priced assets returned");
  const chunks = await Promise.all(
    Array.from({ length: Math.ceil(rows.length / 100) }, (_, i) =>
      rpc
        .getMultipleAccounts(
          rows.slice(i * 100, i * 100 + 100).map((r) => address(r.id)),
          { encoding: "jsonParsed", commitment: "confirmed" },
        )
        .send({ abortSignal: AbortSignal.timeout(8000) })
        .catch(() => null),
    ),
  );
  if (chunks.some((c) => !c)) b.warnings.push("RPC verification incomplete");
  b.slot = chunks[0] ? Number(chunks[0].context.slot) : undefined;
  const tokens = rows.map((r, i) => {
    const flags: string[] = [];
    const data = chunks[Math.floor(i / 100)]?.value[i % 100]?.data;
    const parsed = z
      .object({
        program: z.enum(["spl-token", "spl-token-2022"]),
        parsed: z.object({
          type: z.literal("mint"),
          info: z.object({
            mintAuthority: z.string().nullable(),
            freezeAuthority: z.string().nullable(),
            isInitialized: z.literal(true),
            decimals: z.coerce.number(),
            extensions: z.array(z.unknown()).optional(),
          }),
        }),
      })
      .safeParse(data);
    if (!parsed.success || parsed.data.parsed.info.decimals !== r.decimals)
      flags.push("Mint permissions or metadata unverified");
    else {
      const info = parsed.data.parsed.info;
      if (info.mintAuthority) flags.push("Mint authority active");
      if (info.freezeAuthority) flags.push("Freeze authority active");
      for (const ext of info.extensions ?? []) {
        const type = z.object({ extension: z.string() }).safeParse(ext);
        const name = type.success ? type.data.extension : "unknown";
        if (!["metadataPointer", "tokenMetadata"].includes(name))
          flags.push("Review extension · " + name);
      }
    }
    const volume = (r.stats5m?.buyVolume ?? 0) + (r.stats5m?.sellVolume ?? 0);
    if (r.audit?.isSus) flags.push("Jupiter warning");
    if ((r.audit?.topHoldersPercentage ?? 100) > 45)
      flags.push("High or unknown concentration");
    return {
      mint: r.id,
      creator: r.dev ?? undefined,
      pool: r.firstPool?.id,
      graduated: r.graduatedAt ?? undefined,
      holders: r.holderCount ?? undefined,
      concentration: r.audit?.topHoldersPercentage ?? undefined,
      solUsd: sol,
      volume: r.stats5m ? volume : undefined,
      pressure: volume ? (r.stats5m?.buyVolume ?? 0) / volume : undefined,
      buyers: r.stats5m?.numOrganicBuyers ?? undefined,
      discovery: [
        ...(recent.some((o) => o.id === r.id) ? ["Recent"] : []),
        ...(r.graduatedAt && Date.now() - Date.parse(r.graduatedAt) < 86400000
          ? ["Graduated"]
          : []),
        ...(b.watched?.includes(r.id) ? ["Pinned"] : []),
        ...(organic.some((o) => o.id === r.id) ? ["Organic"] : []),
        ...(trending.some((o) => o.id === r.id) ? ["Trending"] : []),
      ],
      symbol: r.symbol.slice(0, 24),
      name: r.name.slice(0, 80),
      decimals: r.decimals,
      price: r.usdPrice / sol,
      liquidity: r.liquidity ?? 0,
      organic: r.organicScore ?? 0,
      change: r.stats5m?.priceChange ?? 0,
      flags,
      seen: Date.now(),
      icon: r.icon ?? undefined,
      created: r.firstPool?.createdAt,
    };
  });
  return screen(tokens).sort((a, b) => b.organic - a.organic);
}

export async function watch(b: Book, mint: string) {
  if (b.mode !== "market" || !isAddress(mint) || mint === wrapped)
    throw Error("Enter a Solana mainnet token mint other than wrapped SOL.");
  const watched = (b.watched ??= []);
  if (watched.includes(mint)) return;
  if (watched.length >= 20)
    throw Error("Unpin a token first. The limit is 20.");
  if (
    !b.tokens.some(
      (t) => t.mint === mint && !t.flags.includes("Price unavailable"),
    )
  ) {
    const [token] = await discover(b, mint);
    b.tokens = [token, ...b.tokens.filter((t) => t.mint !== mint)];
    // Re-evaluate collisions against the existing scan, preserving audit warnings.
    for (const t of b.tokens)
      t.flags = t.flags.filter((s) => !s.startsWith("Shared identity"));
    screen(b.tokens);
    for (const t of b.tokens) t.flags = [...new Set(t.flags)];
    b.history[mint] = [{ time: token.seen, value: token.price }];
  }
  watched.unshift(mint);
}

export async function quote(t: Token, buy: boolean, amount: string, b: Book) {
  if (b.mode === "sandbox") {
    const rate = 10 ** t.decimals / (SOL * t.price);
    const impact =
      1 /
      (1 +
        ((buy
          ? Number(amount) / SOL
          : (Number(amount) * t.price) / 10 ** t.decimals) *
          150) /
          (t.liquidity / 2));
    return BigInt(
      Math.floor(Number(amount) * (buy ? rate : 1 / rate) * impact * 0.997),
    );
  }
  const [inputMint, outputMint] = buy
    ? [wrapped, address(t.mint)]
    : [address(t.mint), wrapped];
  const params = new URLSearchParams({
    inputMint,
    outputMint,
    amount,
    slippageBps: String(b.rules.slippageBps),
  });
  const q = z
    .object({
      inputMint: z.literal(inputMint),
      outputMint: z.literal(outputMint),
      inAmount: z.literal(amount),
      outAmount: z.string().regex(/^\d+$/),
    })
    .parse(await jupiter("swap/v2/order?" + params));
  return BigInt(q.outAmount);
}

export function sandbox(tick: number) {
  const names = [
    "PULSE",
    "EMBER",
    "NOVA",
    "LUNA",
    "PIXEL",
    "WAVE",
    "MOSS",
    "NOVA",
  ];
  return screen(
    names.map((symbol, i) => {
      const price = (n: number) =>
        0.00001 *
        (i + 1) ** 2 *
        (1 +
          0.12 * Math.sin(n / 6 + i * 2) +
          0.025 * Math.cos(n / 2 + i) +
          0.06 * Math.sin(n / 16 + i));
      return {
        symbol,
        volume: 100000 * (1 + 0.5 * Math.sin(tick / 3 + i)),
        pressure: 0.5 + 0.18 * Math.cos(tick / 5 + i),
        solUsd: 150,
        holders: 1000 + tick,
        buyers: 50,
        name: symbol + " demo",
        mint: "demo-" + i,
        decimals: 6,
        price: price(tick),
        change: 100 * (price(tick) / price(tick - 5) - 1),
        organic: 96 - i * 5,
        liquidity: 975000 / (i + 1),
        flags: [],
        seen: Date.now(),
      };
    }),
  );
}
export async function marks(mints: string[]) {
  const rows = await list(
    "search?query=" + [wrapped, ...mints.slice(0, 49)].join(","),
  );
  const sol = rows.find((t) => t.id === wrapped)?.usdPrice;
  if (!sol) throw Error("SOL mark unavailable");
  return new Map(
    rows.map((r) => [
      String(r.id),
      {
        price: r.usdPrice / sol,
        liquidity: r.liquidity ?? 0,
        seen: Date.now(),
      },
    ]),
  );
}
export async function networkFee() {
  const samples = await rpc
    .getRecentPrioritizationFees()
    .send({ abortSignal: AbortSignal.timeout(3500) });
  const fees = samples
    .map((s) => Number(s.prioritizationFee))
    .sort((a, b) => a - b);
  return 5000 + Math.ceil((fees[Math.floor(fees.length * 0.75)] ?? 0) * 0.25);
}
