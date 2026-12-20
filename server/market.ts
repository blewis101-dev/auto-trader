import { address, createSolanaRpc, isAddress } from "@solana/kit";
import { z } from "zod";
import { SOL, type Book, type Token } from "../shared/model";

const wrapped = address("So11111111111111111111111111111111111111112");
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
  firstPool: z.object({ createdAt: z.string() }).nullish(),
  stats5m: z.object({ priceChange: z.number().nullish() }).nullish(),
  audit: z
    .object({
      topHoldersPercentage: z.number().nullish(),
      isSus: z.boolean().nullish(),
    })
    .nullish(),
});
async function jupiter(path: string) {
  const key = process.env.JUPITER_API_KEY;
  if (!key) throw Error("Set JUPITER_API_KEY in .env and restart.");
  const res = await fetch("https://api.jup.ag/" + path, {
    headers: { "x-api-key": key },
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

export async function discover(b: Book) {
  const known = [wrapped, ...b.positions.map((p) => address(p.mint))];
  const [held, organic, trending] = await Promise.all([
    list("search?query=" + known.join(",")),
    list("toporganicscore/5m?limit=30"),
    list("toptrending/5m?limit=30"),
  ]);
  const sol = held.find((a) => a.id === wrapped)?.usdPrice;
  if (!sol) throw Error("Missing SOL price");
  const rows = [
    ...new Map(
      [...organic, ...trending, ...held].map((r) => [r.id, r]),
    ).values(),
  ].filter((r) => r.id !== wrapped);
  if (!rows.length) throw Error("No priced assets returned");
  const accounts = await rpc
    .getMultipleAccounts(
      rows.map((r) => address(r.id)),
      { encoding: "jsonParsed", commitment: "confirmed" },
    )
    .send({ abortSignal: AbortSignal.timeout(8000) });
  b.slot = Number(accounts.context.slot);
  const tokens = rows.map((r, i) => {
    const flags: string[] = [];
    const data = accounts.value[i]?.data;
    const parsed = z
      .object({
        program: z.enum(["spl-token", "spl-token-2022"]),
        parsed: z.object({
          type: z.literal("mint"),
          info: z.object({
            mintAuthority: z.null(),
            freezeAuthority: z.null(),
            isInitialized: z.literal(true),
            decimals: z.coerce.number(),
            extensions: z.array(z.unknown()).optional(),
          }),
        }),
      })
      .safeParse(data);
    if (!parsed.success || parsed.data.parsed.info.decimals !== r.decimals)
      flags.push("Mint permissions or metadata unverified");
    else if (parsed.data.parsed.info.extensions?.length)
      flags.push("Token extensions require review");
    if (r.audit?.isSus) flags.push("Jupiter warning");
    if ((r.audit?.topHoldersPercentage ?? 100) > 45)
      flags.push("High or unknown concentration");
    return {
      mint: r.id,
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
