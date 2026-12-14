import type { FeedItem, StoreFeed } from "./models.ts";
import { parsePromos, type RawPromo } from "./promo.ts";

export const FEED_BASE_URL = "https://sali-feed.barak121.workers.dev";

interface RawFeed {
  v: number;
  chainId: string;
  storeId: string;
  updatedAt: string;
  items: [string, string, number, number | null, string, string, 0 | 1][];
  promos?: RawPromo[];
}

/** A downloaded feed has the expected shape (checked before it is saved on the phone). */
export function isRawFeed(x: unknown): x is RawFeed {
  const f = x as RawFeed;
  if (!f || typeof f !== "object" || typeof f.chainId !== "string" || !Array.isArray(f.items) || f.items.length === 0) return false;
  if (f.promos !== undefined && !Array.isArray(f.promos)) return false;
  // Rows: [code, name, price, …]. A sample is enough to reject a wrong file without a full scan.
  const step = Math.max(1, Math.floor(f.items.length / 50));
  for (let i = 0; i < f.items.length; i += step) {
    const r = f.items[i] as unknown[];
    if (!Array.isArray(r) || typeof r[0] !== "string" || typeof r[1] !== "string" || typeof r[2] !== "number" || r[0].length > 40 || r[1].length > 200) return false;
  }
  return true;
}

/** Parse feed text, or null when it is not a feed (never throws). */
export function parseFeedText(text: string): StoreFeed | null {
  try {
    const raw: unknown = JSON.parse(text);
    return isRawFeed(raw) ? parseStoreFeed(raw) : null;
  } catch {
    return null;
  }
}

export function parseStoreFeed(raw: RawFeed): StoreFeed {
  const items = new Map<string, FeedItem>();
  for (const [code, name, price, qty, unit, maker, weighted] of raw.items) {
    items.set(code, { code, name, price, qty, unit, maker, weighted: weighted === 1 });
  }
  return { chainId: raw.chainId, storeId: raw.storeId, updatedAt: raw.updatedAt, items, promos: parsePromos(raw.promos) };
}

/** A barcode is shared across chains; short internal codes (produce) belong to one chain. */
export function isSharedBarcode(code: string): boolean {
  return /^\d{8,14}$/.test(code);
}

export function hoursOld(updatedAt: string | undefined, now = Date.now()): number | null {
  if (!updatedAt) return null;
  const t = Date.parse(updatedAt);
  return Number.isNaN(t) ? null : (now - t) / 3_600_000;
}

/** Local (Israel) date "YYYY-MM-DD", `offset` days from now. */
export function israelDay(offset = 0, now = Date.now()): string {
  const d = new Date(now + offset * 86_400_000);
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Jerusalem", year: "numeric", month: "2-digit", day: "2-digit" }).format(d);
}
