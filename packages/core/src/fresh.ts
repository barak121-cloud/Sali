// Split basket (decision 2026-12-14): fresh things are bought in person at the nearby
// supermarket, everything else comes by delivery from the cheapest store. Each item has a
// default from its product type, and the user can change it per item.
import type { BasketItem } from "./models.ts";
import { quoteBasket, type QuoteOptions, type QuoteStore, type StoreQuote } from "./quote.ts";

// Words that mark fresh products: produce, meat/poultry/fish, bakery, deli counter.
const FRESH_WORDS = [
  "עגבני", "מלפפון", "בצל", "שום", "תפוח", "תפו\"א", "תפוחי אדמה", "בטטה", "גזר", "חסה", "כרוב", "ברוקולי", "כרובית",
  "פלפל", "קישוא", "חציל", "דלעת", "תרד", "פטרוזיליה", "כוסברה", "שמיר", "נענע", "סלרי", "פטריות", "אבוקדו", "לימון",
  "בננ", "ענב", "תפוז", "קלמנטינ", "אגס", "אפרסק", "שזיף", "אבטיח", "מלון", "תות", "אננס", "מנגו", "קיווי", "רימון",
  "פירות", "ירקות", "בשר", "בקר", "עוף", "חזה", "שוקיים", "כרעיים", "כנפיים", "פרגית", "הודו", "טחון", "אנטריקוט",
  "צלעות", "סטייק", "כבש", "דג ", "דגים", "סלמון", "אמנון", "דניס", "לברק", "בורי", "פילה", "לחם", "חלה", "חלות",
  "פיתה", "פיתות", "לחמני", "בגט", "מאפה", "עוגה", "בורקס", "קרואסון",
];
// Packaged versions of the same words stay with delivery: frozen, canned, dry, long-life.
const PACKAGED_WORDS = ["קפוא", "שימורים", "שימור", "מיובש", "יבש", "אבקה", "פירורי", "קרקר", "קפואים", "בקופסה", "מרק", "רוטב", "תבלין"];

/** The default: true for fresh products (or anything sold by weight). */
export function freshByDefault(name: string, weighted = false): boolean {
  if (weighted) return true;
  const n = ` ${name} `;
  if (PACKAGED_WORDS.some((w) => n.includes(w))) return false;
  return FRESH_WORDS.some((w) => n.includes(w));
}

export const isInStore = (item: BasketItem, weighted = false): boolean => item.inStore ?? freshByDefault(item.name, weighted);

export interface FreshSplit {
  /** Cheapest delivery store for everything that is not bought in person. */
  delivery: StoreQuote | null;
  deliveryItemIds: string[];
  /** What the in-store items cost per chain (estimate: the chain's online price list). */
  inStore: { chainId: string; name: string; subtotal: number; missingCount: number }[];
  inStoreItemIds: string[];
}

/** Quote the basket as two parts: delivery (dry) and in person (fresh). */
export function quoteFreshSplit(basket: BasketItem[], stores: QuoteStore[], opts: QuoteOptions = {}, weightedOf: (item: BasketItem) => boolean = () => false): FreshSplit {
  const active = basket.filter((b) => b.qty > 0);
  const fresh = active.filter((b) => isInStore(b, weightedOf(b)));
  const dry = active.filter((b) => !fresh.includes(b));
  const dq = dry.length ? quoteBasket(dry, stores, opts) : null;
  const fq = fresh.length ? quoteBasket(fresh, stores.map((s) => ({ ...s, terms: { deliveryFee: 0, minOrder: 0 } })), opts) : null;
  return {
    delivery: dq?.winner ?? null,
    deliveryItemIds: dry.map((b) => b.id),
    inStore: (fq?.stores ?? []).map((s) => ({ chainId: s.chainId, name: s.name, subtotal: s.subtotal, missingCount: s.missingCount })),
    inStoreItemIds: fresh.map((b) => b.id),
  };
}
