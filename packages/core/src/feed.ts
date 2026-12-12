import type { FeedItem, StoreFeed } from "./models.ts";

export const FEED_BASE_URL = "https://sali-feed.barak121.workers.dev";

interface RawFeed {
  v: number;
  chainId: string;
  storeId: string;
  updatedAt: string;
  items: [string, string, number, number | null, string, string, 0 | 1][];
}

export function parseStoreFeed(raw: RawFeed): StoreFeed {
  const items = new Map<string, FeedItem>();
  for (const [code, name, price, qty, unit, maker, weighted] of raw.items) {
    items.set(code, { code, name, price, qty, unit, maker, weighted: weighted === 1 });
  }
  return { chainId: raw.chainId, storeId: raw.storeId, updatedAt: raw.updatedAt, items };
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
