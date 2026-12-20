import { config } from "./config.ts";
import { isSharedBarcode } from "./feed.ts";
import type { FeedItem, StoreFeed } from "./models.ts";

export interface SearchHit {
  code: string;
  /** Set for internal produce codes that exist only in one chain. */
  codeChain?: string;
  name: string;
  maker: string;
  weighted: boolean;
  /** chainId -> price */
  prices: Record<string, number>;
  score: number;
}

/** Lowercase, drop Hebrew niqqud, quotes and punctuation, collapse spaces. */
export function normalize(text: string): string {
  return text
    .toLowerCase()
    .replace(/[֑-ׇ]/g, "")
    .replace(/["'״׳`]/g, "")
    .replace(/[^0-9A-Za-zÀ-ɏא-ת%.]+/g, " ") // explicit ranges: Unicode property escapes are slow in Hermes
    .replace(/\s+/g, " ")
    .trim();
}

interface Indexed {
  key: string;
  codeChain?: string;
  item: FeedItem;
  chainId: string;
  norm: string;
}

/** Build once per feed load; search is then a linear scan (~30k rows, a few ms). */
export function buildSearchIndex(feeds: StoreFeed[]): Indexed[] {
  const rows: Indexed[] = [];
  for (const f of feeds) {
    for (const item of f.items.values()) {
      const shared = isSharedBarcode(item.code);
      rows.push({
        key: shared ? item.code : `${f.chainId}:${item.code}`,
        codeChain: shared ? undefined : f.chainId,
        item,
        chainId: f.chainId,
        norm: normalize(`${item.name} ${item.maker}`),
      });
    }
  }
  return rows;
}

/** buildSearchIndex in steps with a pause between them (77k rows froze the phone ~2 s). */
export async function buildSearchIndexAsync(feeds: StoreFeed[], pause: () => Promise<void>, every = 3000): Promise<Indexed[]> {
  const rows: Indexed[] = [];
  let n = 0;
  for (const f of feeds) {
    for (const item of f.items.values()) {
      const shared = isSharedBarcode(item.code);
      rows.push({
        key: shared ? item.code : `${f.chainId}:${item.code}`,
        codeChain: shared ? undefined : f.chainId,
        item,
        chainId: f.chainId,
        norm: normalize(`${item.name} ${item.maker}`),
      });
      if (++n % every === 0) await pause();
    }
  }
  return rows;
}

export function search(index: Indexed[], query: string, limit: number = config.searchLimit): SearchHit[] {
  const q = query.trim();
  if (!q) return [];
  const digits = /^\d{3,14}$/.test(q);
  const terms = digits ? [] : normalize(q).split(" ").filter(Boolean);
  if (!digits && !terms.length) return [];
  const hits = new Map<string, SearchHit>();
  for (const row of index) {
    let score = 0;
    if (digits) {
      if (row.item.code === q) score = 100;
      else if (q.length >= 5 && row.item.code.endsWith(q)) score = 50;
      else continue;
    } else {
      let ok = true;
      for (const t of terms) {
        const at = row.norm.indexOf(t);
        if (at < 0) {
          ok = false;
          break;
        }
        score += at === 0 ? 3 : row.norm[at - 1] === " " ? 2 : 1;
      }
      if (!ok) continue;
      score -= row.norm.length / 200; // shorter names first
    }
    const hit = hits.get(row.key);
    if (hit) {
      hit.prices[row.chainId] = row.item.price;
      hit.score = Math.max(hit.score, score) + 0.5; // sold in more stores
    } else {
      hits.set(row.key, {
        code: row.item.code,
        codeChain: row.codeChain,
        name: row.item.name,
        maker: row.item.maker,
        weighted: row.item.weighted,
        prices: { [row.chainId]: row.item.price },
        score,
      });
    }
  }
  return [...hits.values()].sort((a, b) => b.score - a.score || a.name.localeCompare(b.name, "he")).slice(0, limit);
}
