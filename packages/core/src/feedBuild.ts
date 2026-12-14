// Builds the compact feed from transparency files on the Android phone (for chains that block
// downloads from outside Israel). Same output as services/price-feed/build_feed.py.
import type { RawPromo } from "./promo.ts";

export type RawItem = [string, string, number, number | null, string, string, 0 | 1];

// Closing tags may carry spaces before ">" (Hazi Hinam writes "</StoreName >").
const TAG = /<([A-Za-z_][\w.-]*)(?:\s[^>]*)?>([^<]*)<\/\1\s*>/g;

function decodeEntities(s: string): string {
  return s
    .replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">")
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCharCode(parseInt(n, 16))).replace(/&amp;/g, "&");
}

/** Leaf fields of one XML block, tag names lowercased; first occurrence wins. */
export function leafFields(block: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const m of block.matchAll(TAG)) {
    const k = m[1].toLowerCase();
    if (!(k in out)) out[k] = decodeEntities(m[2].trim());
  }
  return out;
}

const blockRe = (name: string) => new RegExp(`<${name}(?:\\s[^>]*)?>([\\s\\S]*?)</${name}\\s*>`, "gi");

/** Every block whose element name matches `name` (case-insensitive). */
export function blocks(xml: string, name: string): string[] {
  return [...xml.matchAll(blockRe(name))].map((m) => m[1]);
}

/** blocks() that hands control back every `every` matches (large files on the phone). */
export async function blocksAsync(xml: string, name: string, pause: () => Promise<void>, every = 300): Promise<string[]> {
  const re = blockRe(name);
  const out: string[] = [];
  let m: RegExpExecArray | null;
  while ((m = re.exec(xml))) {
    out.push(m[1]);
    if (out.length % every === 0) await pause();
  }
  return out;
}

const num = (s: string | undefined): number | null => {
  const n = Number((s ?? "").trim());
  return Number.isFinite(n) && (s ?? "").trim() !== "" ? Math.round(n * 100) / 100 : null;
};

export function parseStoresXml(xml: string): Record<string, string>[] {
  return blocks(xml, "Store").map(leafFields).filter((s) => s.storeid);
}

const ONLINE_WORDS = ["אונליין", "online", "אינטרנט", "משלוחים", "מרלוג"];

/** Online-capable stores, best first: an online word in the name ("אינטרנט", "אונליין"…),
 * then store type 2 (online), then type 3 (mixed). Live data, Dec 2026: Victory 097 "אינטרנט" (type 2)
 * beats 077 "לוד נתב"ג" (type 3); Carrefour 471 "קרפור אונליין" beats 473 "@ קוויק" (both type 2). */
export function onlineStores(stores: Record<string, string>[]): Record<string, string>[] {
  const rank = (s: Record<string, string>): number => {
    const name = (s.storename ?? "").toLowerCase();
    const type = (s.storetype ?? "").trim();
    const word = ONLINE_WORDS.some((w) => name.includes(w));
    if (word && type !== "1") return 0;
    if (word) return 1;
    if (type === "2") return 2;
    if (type === "3") return 3;
    return 9;
  };
  return stores
    .map((s, i) => ({ s, i, r: rank(s) }))
    .filter((x) => x.r < 9)
    .sort((a, b) => a.r - b.r || a.i - b.i)
    .map((x) => x.s);
}

function addItemRow(best: Map<string, { updated: string; row: RawItem }>, b: string): void {
  const r = leafFields(b);
  const code = (r.itemcode ?? "").trim();
  const name = (r.itemname ?? r.itemnm ?? "").split(/\s+/).join(" ").trim();
  const price = num(r.itemprice);
  if (!code || !name || !price || price <= 0) return;
  let maker = (r.manufacturername ?? r.manufacturename ?? "").split(/\s+/).join(" ").trim();
  if (["לא ידוע", "כללי", "unknown"].includes(maker)) maker = "";
  const row: RawItem = [code, name, price, num(r.quantity), (r.unitqty ?? r.unitofmeasure ?? "").trim(), maker, r.bisweighted?.trim() === "1" ? 1 : 0];
  const updated = (r.priceupdatedate ?? r.priceupdatetime ?? "").trim();
  const prev = best.get(code);
  if (!prev || updated >= prev.updated) best.set(code, { updated, row });
}

const sortedRows = (best: Map<string, { updated: string; row: RawItem }>): RawItem[] =>
  [...best.values()].map((v) => v.row).sort((a, b) => (a[0] < b[0] ? -1 : 1));

export function compactItemsXml(xml: string): RawItem[] {
  const best = new Map<string, { updated: string; row: RawItem }>();
  for (const b of blocks(xml, "Item")) addItemRow(best, b);
  return sortedRows(best);
}

/** Same as compactItemsXml, but hands control back every `every` items so the phone's
 * screen keeps responding while a large price file is read in the background. */
export async function compactItemsXmlAsync(xml: string, pause: () => Promise<void>, every = 400): Promise<RawItem[]> {
  const best = new Map<string, { updated: string; row: RawItem }>();
  const list = await blocksAsync(xml, "Item", pause);
  for (let i = 0; i < list.length; i++) {
    addItemRow(best, list[i]);
    if (i % every === every - 1) await pause();
  }
  return sortedRows(best);
}

function promoDate(f: Record<string, string>, which: "start" | "end"): string | null {
  let dt = f[`promotion${which}datetime`];
  if (dt) {
    dt = dt.slice(0, 16);
    const t = dt.slice(10);
    if (which === "end" && t >= "T00:00" && t <= "T05:59") {
      const prev = new Date(`${dt.slice(0, 10)}T12:00:00Z`);
      prev.setUTCDate(prev.getUTCDate() - 1);
      return `${prev.toISOString().slice(0, 10)}T23:59`;
    }
    return dt;
  }
  const d = f[`promotion${which}date`];
  if (!d) return null;
  const h = (f[`promotion${which}hour`] || (which === "start" ? "00:00" : "23:59")).slice(0, 5);
  return `${d.slice(0, 10)}T${h}`;
}

/** Same rules as build_feed._set_price: description, per-unit field, then plausibility. */
export function setPrice(dp: number, q: number, f: Record<string, string>, full: number): number | null {
  const plausible = (v: number) => {
    const d = 1 - v / full;
    return d >= 0.05 && d <= 0.7;
  };
  const perUnitTotal = Math.round(dp * q * 100) / 100;
  if (q <= 1) return plausible(dp) ? dp : null;
  const descPrices = [...(f.promotiondescription ?? "").matchAll(/ב\s*-?\s*(\d+(?:\.\d+)?)/g)].map((m) => Number(m[1]));
  if (descPrices.some((x) => Math.abs(x - dp) < 0.011) && plausible(dp)) return dp;
  const per = Number(f.discountedpricepermida || 0);
  if (per > 0 && Math.abs(per * q - dp) < 0.02 && plausible(dp)) return dp;
  if (per > 0 && Math.abs(per - dp) < 0.011 && plausible(perUnitTotal)) return perUnitTotal;
  if (plausible(dp)) return dp;
  if (plausible(perUnitTotal)) return perUnitTotal;
  return null;
}

/** Promotions the quote engine evaluates; same output as build_feed.compact_promos. */
function promoRow(b: string, prices: Map<string, number>, today: string): RawPromo | null {
  // Most chains: <Item>; Hazi Hinam: <PromotionItem> with the reward fields inside it.
  const itemsXml = blocks(b, "Item").length ? blocks(b, "Item") : blocks(b, "PromotionItem");
  const head = b.replace(/<PromotionItems[\s\S]*?<\/PromotionItems>/gi, "").replace(/<Clubs[\s\S]*?<\/Clubs>/gi, "");
  const f = leafFields(head);
  if (f.additionaliscoupon === "1" || f.additionalistotal === "1") return null;
  if (!["0", "", undefined].includes(f.additionalgiftcount)) return null;
  const start = promoDate(f, "start");
  const end = promoDate(f, "end");
  if (!end || end.slice(0, 10) < today) return null;
  const items = itemsXml.map(leafFields).filter((it) => prices.has(it.itemcode) && ["0", "", undefined].includes(it.isgiftitem));
  if (!items.length) return null;
  const lead: Record<string, string> = { ...f };
  for (const [k, v] of Object.entries(items[0])) if (v !== "") lead[k] = v;
  const reward = (lead.rewardtype ?? "").trim();
  const q = Number(lead.minqty || 1) || 1;
  // Victory writes weight deals with a fractional MinQty (0.25 kg…); their meaning is unclear,
  // so they are skipped (pessimistic: never promise a saving we cannot read for sure).
  if (q < 1) return null;
  const mx = Number(lead.maxqty || 0) || 0;
  const basket = Math.max(Number(f.additionalminbasketamount || 0) || 0, Number(f.minpurchaseamount || 0) || 0);
  const clubs = [...b.matchAll(/<ClubId>([^<]*)<\/ClubId>/gi)].map((m) => m[1].trim());
  const club: 0 | 1 = !clubs.length || clubs.some((c) => c.startsWith("0")) ? 0 : 1;
  const codes = [...new Set(items.map((it) => it.itemcode))].sort();
  const ref = Math.min(...codes.map((c) => prices.get(c)!));
  let kind: "p" | "%";
  let value: number | null;
  // "1" = price for MinQty. Hazi Hinam (live, Dec 2026) writes "N for X" deals as 10 and 11
  // ("2 ב-32", "מארז 24 ב-60.50"); setPrice() still checks the discount is plausible.
  if (reward === "1" || reward === "10" || reward === "11") {
    const dp = Number(lead.discountedprice || 0);
    if (!(dp > 0)) return null;
    value = setPrice(dp, q, lead, ref * q);
    kind = "p";
  } else if (reward === "2") {
    let r = Number(lead.discountrate || 0);
    if (r > 100) r = r / 100;
    if (!(r > 0 && r < 100)) return null;
    value = Math.round(r * 100) / 100;
    kind = "%";
  } else return null;
  if (value == null) return null;
  const desc = (f.promotiondescription ?? "").split(/\s+/).join(" ").trim().slice(0, 60);
  return [f.promotionid ?? "", desc, start, end, kind, q, mx, value, basket, club, codes];
}

export function compactPromosXml(xml: string, prices: Map<string, number>, today: string): RawPromo[] {
  const out: RawPromo[] = [];
  for (const b of blocks(xml, "Promotion")) {
    const row = promoRow(b, prices, today);
    if (row) out.push(row);
  }
  return out;
}

/** compactPromosXml that hands control back every `every` promotions (see compactItemsXmlAsync). */
export async function compactPromosXmlAsync(xml: string, prices: Map<string, number>, today: string, pause: () => Promise<void>, every = 100): Promise<RawPromo[]> {
  const out: RawPromo[] = [];
  const list = await blocksAsync(xml, "Promotion", pause);
  for (let i = 0; i < list.length; i++) {
    const row = promoRow(list[i], prices, today);
    if (row) out.push(row);
    if (i % every === every - 1) await pause();
  }
  return out;
}

/** bytesToText that hands control back about every 256 KB, so the screen keeps responding. */
export async function bytesToTextAsync(u8: Uint8Array, pause: () => Promise<void>, step = 262144): Promise<string> {
  const utf16 = u8.length >= 2 && u8[0] === 0xff && u8[1] === 0xfe;
  let start = utf16 ? 2 : u8[0] === 0xef && u8[1] === 0xbb && u8[2] === 0xbf ? 3 : 0;
  const parts: string[] = [];
  while (start < u8.length) {
    let end = Math.min(u8.length, start + step);
    if (utf16) end -= (end - start) % 2;
    else while (end < u8.length && (u8[end] & 0xc0) === 0x80) end++; // never split a UTF-8 character
    parts.push(utf16 ? bytesToText(concatBom(u8.subarray(start, end))) : bytesToText(u8.subarray(start, end)));
    start = end;
    await pause();
  }
  return parts.join("");
}

const concatBom = (body: Uint8Array): Uint8Array => {
  const out = new Uint8Array(body.length + 2);
  out[0] = 0xff;
  out[1] = 0xfe;
  out.set(body, 2);
  return out;
};

/** Bytes of a transparency file (already gunzipped) to text: UTF-16 with a BOM, else UTF-8. */
export function bytesToText(u8: Uint8Array): string {
  if (u8.length >= 2 && u8[0] === 0xff && u8[1] === 0xfe) {
    let s = "";
    for (let i = 2; i < u8.length - 1; i += 16384) {
      const end = Math.min(u8.length - 1, i + 16384);
      const codes: number[] = [];
      for (let j = i; j < end; j += 2) codes.push(u8[j] | (u8[j + 1] << 8));
      s += String.fromCharCode(...codes);
    }
    return s;
  }
  // UTF-8 decode without TextDecoder (not in every JS engine).
  let s = "";
  let i = u8[0] === 0xef && u8[1] === 0xbb && u8[2] === 0xbf ? 3 : 0;
  const chunk: number[] = [];
  const flush = () => {
    s += String.fromCharCode(...chunk);
    chunk.length = 0;
  };
  while (i < u8.length) {
    const c = u8[i++];
    let cp = c;
    if (c >= 0xf0) cp = ((c & 7) << 18) | ((u8[i++] & 63) << 12) | ((u8[i++] & 63) << 6) | (u8[i++] & 63);
    else if (c >= 0xe0) cp = ((c & 15) << 12) | ((u8[i++] & 63) << 6) | (u8[i++] & 63);
    else if (c >= 0xc0) cp = ((c & 31) << 6) | (u8[i++] & 63);
    if (cp > 0xffff) {
      cp -= 0x10000;
      chunk.push(0xd800 + (cp >> 10), 0xdc00 + (cp & 1023));
    } else chunk.push(cp);
    if (chunk.length > 8000) flush();
  }
  flush();
  return s;
}

/**
 * Kind, store id and a 12-digit timestamp (YYYYMMDDHHMM) from a transparency file name.
 * Formats seen live (Dec 2026):
 *   PriceFull7290055700007-0123-202612130300.gz          (store, stamp)
 *   PriceFull7290696200003-001-097-20261213-052024.gz    (sub-chain, store, date-time) Victory, Carrefour, Hazi Hinam
 *   Stores7290696200003-000-20261213060100-060100.gz     (14-digit stamp, then time again) Victory
 *   StoresFull7290700100008-000-20261213-001616.gz       Hazi Hinam
 */
export function parseFileName(name: string): { kind: string; storeId: string | null; stamp: string } | null {
  const m = name.trim().match(/^(PriceFull|PromoFull|StoresFull|Stores|Price|Promo)(\d{13})[-_]?(.*)$/i);
  if (!m) return null;
  const rest = m[3].replace(/(\.(gz|xml|zip|json))+$/i, "");
  const parts = rest.split(/[-_]/).filter(Boolean);
  const at = parts.findIndex((p) => /^20\d{6}(\d{4,6})?$/.test(p));
  if (at < 0) return null;
  const date = parts[at];
  const next = parts[at + 1];
  const time = date.length === 8 && next && /^\d{4,6}$/.test(next) ? next : date.slice(8);
  const stamp = (date.slice(0, 8) + time).padEnd(12, "0").slice(0, 12);
  const storeId = at > 0 ? parts[at - 1] : null;
  return { kind: m[1].toLowerCase(), storeId, stamp };
}

/** A file-name stamp (YYYYMMDDHHMM, Israel local time) as an ISO time. */
export function stampToIso(stamp: string): string | null {
  const m = stamp.match(/^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})$/);
  if (!m) return null;
  const [y, mo, d, h, mi] = m.slice(1).map(Number);
  const asUtc = Date.UTC(y, mo - 1, d, h, mi);
  // Israel's offset at that moment (+2 in winter, +3 in summer), read from Intl.
  const parts = new Intl.DateTimeFormat("en-GB", { timeZone: "Asia/Jerusalem", hour: "2-digit", hourCycle: "h23", day: "2-digit" }).formatToParts(new Date(asUtc));
  const lh = Number(parts.find((p) => p.type === "hour")?.value ?? h);
  const ld = Number(parts.find((p) => p.type === "day")?.value ?? d);
  let offset = lh - new Date(asUtc).getUTCHours() + (ld !== new Date(asUtc).getUTCDate() ? (ld > new Date(asUtc).getUTCDate() || ld === 1 ? 24 : -24) : 0);
  if (offset < 0 || offset > 4) offset = 2;
  return new Date(asUtc - offset * 3600_000).toISOString();
}
