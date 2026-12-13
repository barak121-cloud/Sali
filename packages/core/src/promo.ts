// Promotions (QUO-1..5). Supported types (QUO-2): a price for N units ("2 ב-15", also
// mix-and-match across a group of products) and percent off. Anything else never reaches
// the app (the feed drops unknown types, coupons and gifts). Promotions do not stack:
// each basket line takes part in at most one promotion, the one that saves the most.

export interface FeedPromo {
  id: string;
  desc: string;
  start: string | null; // "YYYY-MM-DDTHH:MM", Israel time
  end: string;
  type: "p" | "%";
  minQty: number;
  maxQty: number; // 0 = no limit
  value: number; // type p: price of minQty units together; type %: percent off
  minBasket: number; // QUO-4
  club: boolean; // QUO-3
  codes: string[];
}

export type RawPromo = [string, string, string | null, string, "p" | "%", number, number, number, number, 0 | 1, string[]];

export function parsePromos(raw: RawPromo[] | undefined): FeedPromo[] {
  return (raw ?? []).map(([id, desc, start, end, type, minQty, maxQty, value, minBasket, club, codes]) => ({
    id, desc, start, end, type, minQty, maxQty, value, minBasket, club: club === 1, codes,
  }));
}

/** QUO-5: valid at some time on the delivery day (local date "YYYY-MM-DD"). */
export function validOn(p: FeedPromo, day: string): boolean {
  const dayStart = `${day}T00:00`;
  const dayEnd = `${day}T23:59`;
  return (!p.start || p.start <= dayEnd) && p.end >= dayStart;
}

export interface PromoLine {
  itemId: string;
  code: string;
  qty: number;
  unitPrice: number;
}

export interface AppliedPromo {
  promoId: string;
  desc: string;
  saving: number;
  /** Saving share per basket line, for the store breakdown. */
  perLine: Record<string, number>;
}

const r2 = (n: number) => Math.round(n * 100) / 100;

/** Saving of one promotion on a group of lines (pessimistic: the promotion covers the cheapest units). */
export function promoSaving(p: FeedPromo, lines: PromoLine[]): AppliedPromo | null {
  const group = lines.filter((l) => p.codes.includes(l.code) && l.qty > 0);
  if (!group.length) return null;
  const totalQty = group.reduce((s, l) => s + l.qty, 0);
  if (totalQty + 1e-9 < p.minQty) return null;
  let cap = p.maxQty > 0 ? Math.min(totalQty, p.maxQty) : totalQty;
  const perLine: Record<string, number> = {};
  if (p.type === "%") {
    let saving = 0;
    for (const l of [...group].sort((a, b) => a.unitPrice - b.unitPrice)) {
      const q = Math.min(l.qty, cap);
      if (q <= 0) break;
      const s = l.unitPrice * q * (p.value / 100);
      perLine[l.itemId] = r2((perLine[l.itemId] ?? 0) + s);
      saving += s;
      cap -= q;
    }
    return saving > 0.004 ? { promoId: p.id, desc: p.desc, saving: r2(saving), perLine } : null;
  }
  // Price for N units: number of complete sets within the cap.
  const sets = Math.floor((cap + 1e-9) / p.minQty);
  if (sets < 1) return null;
  let units = sets * p.minQty;
  const covered: { l: PromoLine; q: number }[] = [];
  let regular = 0;
  for (const l of [...group].sort((a, b) => a.unitPrice - b.unitPrice)) {
    const q = Math.min(l.qty, units);
    if (q <= 0) break;
    covered.push({ l, q });
    regular += l.unitPrice * q;
    units -= q;
  }
  const saving = regular - sets * p.value;
  if (saving <= 0.004) return null;
  for (const { l, q } of covered) perLine[l.itemId] = r2((perLine[l.itemId] ?? 0) + (saving * (l.unitPrice * q)) / regular);
  return { promoId: p.id, desc: p.desc, saving: r2(saving), perLine };
}

export interface PromoOptions {
  day: string;
  clubMember: boolean;
}

/**
 * Chooses non-overlapping promotions greedily by saving. Promotions with a minimum basket
 * (QUO-4) count only if the basket still passes the amount after the other discounts.
 */
export function applyPromos(promos: FeedPromo[], lines: PromoLine[], opts: PromoOptions): AppliedPromo[] {
  const usable = promos.filter((p) => validOn(p, opts.day) && (!p.club || opts.clubMember));
  if (!usable.length || !lines.length) return [];
  const byCode = new Map<string, FeedPromo[]>();
  for (const p of usable) for (const c of p.codes) byCode.set(c, [...(byCode.get(c) ?? []), p]);
  const relevant = new Set<FeedPromo>();
  for (const l of lines) for (const p of byCode.get(l.code) ?? []) relevant.add(p);

  const used = new Set<string>();
  const chosen: AppliedPromo[] = [];
  const candidates = [...relevant];
  const evaluate = (p: FeedPromo) => promoSaving(p, lines.filter((l) => !used.has(l.itemId)));
  for (const pass of [false, true]) {
    let pool = candidates.filter((p) => (p.minBasket > 0) === pass);
    while (pool.length) {
      let best: { p: FeedPromo; a: AppliedPromo } | null = null;
      for (const p of pool) {
        const a = evaluate(p);
        if (a && (!best || a.saving > best.a.saving)) best = { p, a };
      }
      if (!best) break;
      if (pass) {
        const subtotal = lines.reduce((s, l) => s + l.unitPrice * l.qty, 0) - chosen.reduce((s, c) => s + c.saving, 0);
        if (subtotal < best.p.minBasket) {
          pool = pool.filter((p) => p !== best!.p);
          continue;
        }
      }
      chosen.push(best.a);
      for (const id of Object.keys(best.a.perLine)) used.add(id);
      pool = pool.filter((p) => p !== best!.p);
    }
  }
  return chosen;
}
