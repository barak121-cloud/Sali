// Quote engine: shelf prices, promotions valid on the delivery day (QUO-1..5), delivery fee,
// minimum order (QUO-6), equal baskets (QUO-7), tie-break (QUO-8) and split (QUO-9, QUO-11).
import { config } from "./config.ts";
import { isSharedBarcode } from "./feed.ts";
import type { BasketItem, ChainTerms, FeedItem, StoreFeed } from "./models.ts";
import { applyPromos, type PromoLine } from "./promo.ts";

export interface QuoteStore {
  chainId: string;
  name: string;
  feed: StoreFeed;
  terms: ChainTerms;
  clubMember?: boolean;
  /** Items of each product type in this store (catalog.byStore), for "no brand preference". */
  typeItems?: Map<string, FeedItem[]>;
}

export interface QuoteOptions {
  /** Delivery day, local "YYYY-MM-DD". Without it promotions are not applied. */
  day?: string;
}

export interface QuoteLine {
  itemId: string;
  name: string;
  qty: number;
  /** Matched product in this store, if any. */
  match?: FeedItem;
  /** qty × unit price in this store after promotions, or the substitute price if missing. */
  amount: number;
  /** Before promotions. */
  regularAmount: number;
  promoDesc?: string;
  missing: boolean;
  /** Weighted items are estimates (docs/02). */
  estimated: boolean;
}

export interface StoreQuote {
  chainId: string;
  name: string;
  lines: QuoteLine[];
  /** Sum of the items this store has. */
  subtotal: number;
  /** Missing items priced at the cheapest other store (QUO-7). */
  missingCost: number;
  promoSaving: number;
  missingCount: number;
  deliveryFee: number;
  /** Equal-basket total used for ranking. */
  total: number;
  coverage: number;
  /** ILS still needed to reach the minimum order (0 if met). QUO-6. */
  belowMinBy: number;
  eligible: boolean;
  updatedAt: string;
}

export interface SplitPart {
  chainId: string;
  name: string;
  itemIds: string[];
  subtotal: number;
  deliveryFee: number;
}

export interface SplitQuote {
  parts: [SplitPart, SplitPart];
  total: number;
  saving: number;
}

export interface QuoteResult {
  stores: StoreQuote[];
  winner: StoreQuote | null;
  /** True when no store is eligible and the winner is the best fallback. */
  winnerIsFallback: boolean;
  split: SplitQuote | null;
  /** Items no store sells; not counted anywhere. */
  unpriced: BasketItem[];
  itemCount: number;
}

const round2 = (n: number) => Math.round(n * 100) / 100;

function priceIn(store: QuoteStore, item: BasketItem): FeedItem | undefined {
  if (item.mode === "any" && item.sig) {
    // No brand preference: the cheapest product of the same type in this store.
    const list = store.typeItems?.get(item.sig);
    if (list?.length) return list.reduce((a, b) => (b.price < a.price ? b : a));
    // Without a type index, fall back to the exact product.
  }
  if (!isSharedBarcode(item.code) && item.codeChain && item.codeChain !== store.chainId) return undefined;
  return store.feed.items.get(item.code);
}

function promoLines(store: QuoteStore, items: BasketItem[]): PromoLine[] {
  const out: PromoLine[] = [];
  for (const item of items) {
    const m = priceIn(store, item);
    if (m) out.push({ itemId: item.id, code: m.code, qty: item.qty, unitPrice: m.price });
  }
  return out;
}

function storePromos(store: QuoteStore, items: BasketItem[], opts: QuoteOptions) {
  if (!opts.day || !store.feed.promos?.length) return [];
  return applyPromos(store.feed.promos, promoLines(store, items), { day: opts.day, clubMember: !!store.clubMember });
}

export function quoteBasket(basket: BasketItem[], stores: QuoteStore[], opts: QuoteOptions = {}): QuoteResult {
  const active = basket.filter((b) => b.qty > 0);
  // Cheapest unit price of each item across stores, for missing-item substitution.
  const cheapest = new Map<string, number>();
  const unpriced: BasketItem[] = [];
  for (const item of active) {
    let best = Infinity;
    for (const s of stores) {
      const m = priceIn(s, item);
      if (m && m.price < best) best = m.price;
    }
    if (best === Infinity) unpriced.push(item);
    else cheapest.set(item.id, best);
  }
  const priced = active.filter((i) => cheapest.has(i.id));

  const quotes: StoreQuote[] = stores.map((s) => {
    let subtotal = 0;
    let missingCost = 0;
    let have = 0;
    const applied = storePromos(s, priced, opts);
    const saveBy = new Map<string, { saving: number; desc: string }>();
    for (const a of applied)
      for (const [id, v] of Object.entries(a.perLine)) saveBy.set(id, { saving: (saveBy.get(id)?.saving ?? 0) + v, desc: a.desc });
    const lines: QuoteLine[] = priced.map((item) => {
      const match = priceIn(s, item);
      if (match) {
        have++;
        const regularAmount = round2(match.price * item.qty);
        const promo = saveBy.get(item.id);
        const amount = round2(regularAmount - (promo?.saving ?? 0));
        subtotal += amount;
        return { itemId: item.id, name: item.name, qty: item.qty, match, amount, regularAmount, promoDesc: promo?.desc, missing: false, estimated: match.weighted };
      }
      const amount = round2((cheapest.get(item.id) ?? 0) * item.qty);
      missingCost += amount;
      return { itemId: item.id, name: item.name, qty: item.qty, amount, regularAmount: amount, missing: true, estimated: false };
    });
    subtotal = round2(subtotal);
    const promoSaving = round2(applied.reduce((sum, a) => sum + a.saving, 0));
    missingCost = round2(missingCost);
    const coverage = priced.length ? have / priced.length : 0;
    const belowMinBy = round2(Math.max(0, s.terms.minOrder - subtotal));
    const total = round2(subtotal + missingCost + s.terms.deliveryFee);
    return {
      chainId: s.chainId,
      name: s.name,
      lines,
      subtotal,
      missingCost,
      promoSaving,
      missingCount: priced.length - have,
      deliveryFee: s.terms.deliveryFee,
      total,
      coverage,
      belowMinBy,
      eligible: priced.length > 0 && coverage >= config.minCoverage && belowMinBy === 0,
      updatedAt: s.feed.updatedAt,
    };
  });

  const ranked = [...quotes].sort(compareQuotes);
  const eligible = ranked.filter((q) => q.eligible);
  let winner: StoreQuote | null = eligible[0] ?? null;
  let winnerIsFallback = false;
  if (!winner && ranked.length && priced.length) {
    // docs/02 edge cases: no store at 90% -> highest coverage; all below minimum -> cheapest.
    const anyCovered = ranked.filter((q) => q.coverage >= config.minCoverage);
    winner = anyCovered.length ? anyCovered[0] : [...ranked].sort((a, b) => b.coverage - a.coverage || compareQuotes(a, b))[0];
    winnerIsFallback = true;
  }

  const split = winner && !winnerIsFallback ? bestSplit(priced, stores, winner.total, opts) : null;
  return { stores: ranked, winner, winnerIsFallback, split, unpriced, itemCount: priced.length };
}

/** QUO-8: cheapest wins; a gap under the tie threshold goes to higher coverage, then name. */
export function compareQuotes(a: StoreQuote, b: StoreQuote): number {
  if (Math.abs(a.total - b.total) >= config.tieGap) return a.total - b.total;
  if (a.coverage !== b.coverage) return b.coverage - a.coverage;
  if (a.total !== b.total) return a.total - b.total;
  return a.chainId.localeCompare(b.chainId);
}

/** QUO-9 / QUO-11: best split across two stores. Each part must meet its store's minimum. */
export function bestSplit(items: BasketItem[], stores: QuoteStore[], bestSingleTotal: number, opts: QuoteOptions = {}): SplitQuote | null {
  let best: SplitQuote | null = null;
  for (let i = 0; i < stores.length; i++) {
    for (let j = i + 1; j < stores.length; j++) {
      const a = stores[i];
      const b = stores[j];
      const partA: SplitPart = { chainId: a.chainId, name: a.name, itemIds: [], subtotal: 0, deliveryFee: a.terms.deliveryFee };
      const partB: SplitPart = { chainId: b.chainId, name: b.name, itemIds: [], subtotal: 0, deliveryFee: b.terms.deliveryFee };
      let possible = true;
      for (const item of items) {
        const pa = priceIn(a, item);
        const pb = priceIn(b, item);
        if (!pa && !pb) {
          possible = false; // the pair cannot cover the basket
          break;
        }
        const toA = pa && (!pb || pa.price <= pb.price);
        const part = toA ? partA : partB;
        part.itemIds.push(item.id);
        part.subtotal += (toA ? pa! : pb!).price * item.qty;
      }
      if (!possible || !partA.itemIds.length || !partB.itemIds.length) continue;
      // Each part is priced on its own, with the promotions it qualifies for (QUO-11).
      const partItems = (ids: string[]) => items.filter((it) => ids.includes(it.id));
      const savingA = storePromos(a, partItems(partA.itemIds), opts).reduce((s, x) => s + x.saving, 0);
      const savingB = storePromos(b, partItems(partB.itemIds), opts).reduce((s, x) => s + x.saving, 0);
      partA.subtotal = round2(partA.subtotal - savingA);
      partB.subtotal = round2(partB.subtotal - savingB);
      if (partA.subtotal < a.terms.minOrder || partB.subtotal < b.terms.minOrder) continue;
      const total = round2(partA.subtotal + partB.subtotal + partA.deliveryFee + partB.deliveryFee);
      const saving = round2(bestSingleTotal - total);
      if (saving > config.splitMinSaving && (!best || total < best.total)) best = { parts: [partA, partB], total, saving };
    }
  }
  return best;
}
