import type { Book, Token, Point } from "../shared/model";
import { ranked } from "./strategy";
import { similar } from "./enrichment";
const norm = (s: string) =>
  s
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "");
export function classify(b: Book, t: Token, points: Point[], now: number) {
  const registry = (b.registry ??= {});
  const old = registry[t.mint];
  const record = {
    mint: t.mint,
    name: t.name,
    symbol: t.symbol,
    icon: t.icon,
    art: t.art,
    creator: t.creator,
    created: t.created,
    seen: now,
    lastRank: ranked(t) ? now : (old?.lastRank ?? 0),
    liquidity: t.liquidity,
  };
  registry[t.mint] = record;
  if (!ranked(t) && old?.lastRank)
    t.discovery = [...(t.discovery ?? []), "Previously ranked"];
  if (t.mint.startsWith("demo-")) t.discovery = ["Synthetic"];
  const matches = Object.values(registry).filter(
    (o) =>
      o.mint !== t.mint &&
      (norm(o.symbol) === norm(t.symbol) ||
        (norm(o.name) && norm(o.name) === norm(t.name)) ||
        (t.icon && o.icon === t.icon) ||
        similar(t.art, o.art)),
  );
  const older = matches.find(
    (o) =>
      o.created && t.created && Date.parse(o.created) < Date.parse(t.created),
  );
  const related = t.creator
    ? Object.values(registry).filter(
        (o) => o.creator === t.creator && o.mint !== t.mint,
      ).length
    : 0;
  if (matches.length) {
    t.identity =
      (older ? "Earlier pool " + older.mint.slice(0, 8) : "Identity overlap") +
      " · " +
      matches.length +
      " match(es)";
    if (matches.some((o) => similar(t.art, o.art)))
      t.identity += " · similar artwork";
    if (!t.flags.some((x) => x.startsWith("Shared identity")))
      t.flags.push("Shared identity in registry");
  }
  if (related)
    t.identity =
      (t.identity ?? "Creator reused") + " · " + related + " other mint(s)";
  t.grade = t.flags.some((s) =>
    /warning|authority active|permanentDelegate|nonTransferable/i.test(s),
  )
    ? "Rejected"
    : t.flags.some((s) =>
          /identity|unverified|concentration|extension|unrecognized/i.test(s),
        )
      ? "Restricted"
      : t.flags.length || (b.mode === "market" && !ranked(t))
        ? "Observation"
        : "Eligible";
  const p = points.slice(-30),
    a = p.at(-6) ?? p[0];
  if (a?.volume && t.volume !== undefined) t.acceleration = t.volume / a.volume;
  if (a?.holders && t.holders) t.growth = 100 * (t.holders / a.holders - 1);
  if (a?.liquidity) t.retention = (100 * t.liquidity) / a.liquidity;
  const prices = p.map((q) => q.value);
  const changes = prices.slice(1).map((x, i) => x / prices[i] - 1);
  t.volatility =
    100 *
    Math.sqrt(
      changes.reduce((s, x) => s + x * x, 0) / Math.max(1, changes.length),
    );
  if (prices.length < 8) {
    t.stage = "Observing";
    return;
  }
  const high = Math.max(...prices),
    idx = prices.indexOf(high);
  const surge = high / Math.min(...prices.slice(0, idx + 1)) >= 1.08;
  const dip = Math.min(...prices.slice(idx)) <= high * 0.95;
  const base = prices.slice(-5, -1);
  const quiet = Math.max(...base) / Math.min(...base) < 1.04;
  const flow = (t.acceleration ?? 0) > 1.15 && (t.pressure ?? 0) > 0.55;
  const recover =
    surge &&
    dip &&
    idx < prices.length - 4 &&
    quiet &&
    (t.retention ?? 0) >= 75;
  t.stage =
    recover && flow && t.price > Math.max(...base) * 1.005
      ? "Breakout"
      : recover && flow
        ? "Accumulation"
        : recover
          ? "Consolidation"
          : surge && dip
            ? "Pullback"
            : surge
              ? "Momentum"
              : flow
                ? "Volume rising"
                : "Observing";
}
