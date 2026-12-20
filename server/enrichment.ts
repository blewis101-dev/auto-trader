import { address, createSolanaRpcSubscriptions, isAddress } from "@solana/kit";
import type { Book, Token } from "../shared/model";

// Only fetch Jupiter CDN thumbnails. Never follow an arbitrary metadata URL.
const hashes = new Map<string, string>();
async function signature(url: string) {
  if (!url.startsWith("https://static.datapi.jup.ag/")) return "";
  const reply = await fetch(url, {
    redirect: "error",
    signal: AbortSignal.timeout(4000),
  });
  if (
    !reply.ok ||
    !reply.body ||
    !/^image\/(png|jpeg|webp|avif)/.test(
      reply.headers.get("content-type") ?? "",
    )
  )
    return "";
  const chunks: Uint8Array[] = [];
  let size = 0;
  const reader = reply.body.getReader();
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > 1000000) {
      await reader.cancel();
      return "";
    }
    chunks.push(value);
  }
  const { default: sharp } = await import("sharp");
  const data = await sharp(Buffer.concat(chunks), { limitInputPixels: 4000000 })
    .resize(9, 8, { fit: "fill" })
    .greyscale()
    .removeAlpha()
    .raw()
    .toBuffer();
  let bits = "";
  for (let y = 0; y < 8; y++)
    for (let x = 0; x < 8; x++)
      bits += data[y * 9 + x] > data[y * 9 + x + 1] ? "1" : "0";
  const ones = bits.split("1").length - 1;
  return ones > 8 && ones < 56 ? bits : "";
}
export function similar(a?: string, b?: string) {
  if (!a || !b) return false;
  let differences = 0;
  for (let i = 0; i < 64; i++)
    if (a[i] !== b[i] && ++differences > 4) return false;
  return true;
}
export function artwork(tokens: Token[], b: Book) {
  const urls = new Set<string>();
  for (const t of tokens) {
    const record = b.registry?.[t.mint];
    if (!t.icon) continue;
    t.art =
      hashes.get(t.icon) ?? (record?.icon === t.icon ? record?.art : undefined);
    if (t.art === undefined && urls.size < 6) urls.add(t.icon);
  }
  for (const url of urls)
    void signature(url)
      .catch(() => "")
      .then((value) => {
        hashes.set(url, value);
        if (hashes.size > 3000) hashes.delete(hashes.keys().next().value!);
      });
}

const stream = process.env.SOLANA_WS_URL
  ? createSolanaRpcSubscriptions(process.env.SOLANA_WS_URL)
  : undefined;
const pools = new Map<string, AbortController>();
export function subscriptions(b: Book, changed: () => void) {
  if (!stream) return;
  const selected = new Set(
    b.mode === "market"
      ? b.positions.flatMap((p) => {
          const id = b.tokens.find((t) => t.mint === p.mint)?.pool;
          return id && isAddress(id) ? [id] : [];
        })
      : [],
  );
  for (const [id, c] of pools)
    if (!selected.has(address(id))) {
      c.abort();
      pools.delete(id);
    }
  for (const pool of selected) {
    if (pools.has(pool)) continue;
    const controller = new AbortController();
    pools.set(pool, controller);
    void (async () => {
      try {
        const notifications = await stream
          .accountNotifications(pool, {
            encoding: "base64",
            commitment: "confirmed",
          })
          .subscribe({ abortSignal: controller.signal });
        for await (const _ of notifications) changed();
      } catch {
      } finally {
        if (pools.get(pool) === controller) pools.delete(pool);
      }
    })();
  }
}
