// Builds the compact feed from transparency files on the Android phone (for chains that block
// downloads from outside Israel). Same output as services/price-feed/build_feed.py.
import type { RawPromo } from "./promo.ts";

export type RawItem = [string, string, number, number | null, string, string, 0 | 1];

const TAG = /<([A-Za-z_][\w.-]*)(?:\s[^>]*)?>([^<]*)<\/\1>/g;

function decodeEntities(s: string): string {
  return s
    .replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">")
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n))).replace(/&amp;/g, "&");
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

/** Every block whose element name matches `name` (case-insensitive). */
export function blocks(xml: string, name: string): string[] {
  const re = new RegExp(`<${name}(?:\\s[^>]*)?>([\\s\\S]*?)</${name}>`, "gi");
  return [...xml.matchAll(re)].map((m) => m[1]);
}

const num = (s: string | undefined): number | null => {
  const n = Number((s ?? "").trim());
  return Number.isFinite(n) && (s ?? "").trim() !== "" ? Math.round(n * 100) / 100 : null;
};

export function parseStoresXml(xml: string): Record<string, string>[] {
  return blocks(xml, "Store").map(leafFields).filter((s) => s.storeid);
}

const ONLINE_WORDS = ["אונליין", "online", "אינטרנט", "משלוחים", "מרלוג"];

export function onlineStores(stores: Record<string, string>[]): Record<string, string>[] {
  return stores.filter((s) => {
    const name = (s.storename ?? "").toLowerCase();
    return ["2", "3"].includes((s.storetype ?? "").trim()) || ONLINE_WORDS.some((w) => name.includes(w));
  });
}

export function compactItemsXml(xml: string): RawItem[] {
  const best = new Map<string, { updated: string; row: RawItem }>();
  for (const b of blocks(xml, "Item")) {
    const r = leafFields(b);
    const code = (r.itemcode ?? "").trim();
    const name = (r.itemname ?? r.itemnm ?? "").split(/\s+/).join(" ").trim();
    const price = num(r.itemprice);
    if (!code || !name || !price || price <= 0) continue;
    let maker = (r.manufacturername ?? "").split(/\s+/).join(" ").trim();
    if (["לא ידוע", "כללי", "unknown"].includes(maker)) maker = "";
    const row: RawItem = [code, name, price, num(r.quantity), (r.unitqty ?? r.unitofmeasure ?? "").trim(), maker, r.bisweighted?.trim() === "1" ? 1 : 0];
    const updated = (r.priceupdatedate ?? "").trim();
    const prev = best.get(code);
    if (!prev || updated >= prev.updated) best.set(code, { updated, row });
  }
  return [...best.values()].map((v) => v.row).sort((a, b) => (a[0] < b[0] ? -1 : 1));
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
export function compactPromosXml(xml: string, prices: Map<string, number>, today: string): RawPromo[] {
  const out: RawPromo[] = [];
  for (const b of blocks(xml, "Promotion")) {
    const itemsXml = blocks(b, "Item");
    const head = b.replace(/<PromotionItems[\s\S]*?<\/PromotionItems>/gi, "").replace(/<Clubs[\s\S]*?<\/Clubs>/gi, "");
    const f = leafFields(head);
    if (f.additionaliscoupon === "1" || f.additionalistotal === "1") continue;
    if (!["0", "", undefined].includes(f.additionalgiftcount)) continue;
    const start = promoDate(f, "start");
    const end = promoDate(f, "end");
    if (!end || end.slice(0, 10) < today) continue;
    const items = itemsXml.map(leafFields).filter((it) => prices.has(it.itemcode) && ["0", "", undefined].includes(it.isgiftitem));
    if (!items.length) continue;
    const lead: Record<string, string> = { ...f };
    for (const [k, v] of Object.entries(items[0])) if (v !== "") lead[k] = v;
    const reward = (lead.rewardtype ?? "").trim();
    const q = Number(lead.minqty || 1) || 1;
    const mx = Number(lead.maxqty || 0) || 0;
    const basket = Math.max(Number(f.additionalminbasketamount || 0) || 0, Number(f.minpurchaseamount || 0) || 0);
    const clubs = [...b.matchAll(/<ClubId>([^<]*)<\/ClubId>/gi)].map((m) => m[1].trim());
    const club: 0 | 1 = !clubs.length || clubs.some((c) => c.startsWith("0")) ? 0 : 1;
    const codes = [...new Set(items.map((it) => it.itemcode))].sort();
    const ref = Math.min(...codes.map((c) => prices.get(c)!));
    let kind: "p" | "%";
    let value: number | null;
    if (reward === "1") {
      const dp = Number(lead.discountedprice || 0);
      if (!(dp > 0)) continue;
      value = setPrice(dp, q, lead, ref * q);
      kind = "p";
    } else if (reward === "2") {
      let r = Number(lead.discountrate || 0);
      if (r > 100) r = r / 100;
      if (!(r > 0 && r < 100)) continue;
      value = Math.round(r * 100) / 100;
      kind = "%";
    } else continue;
    if (value == null) continue;
    const desc = (f.promotiondescription ?? "").split(/\s+/).join(" ").trim().slice(0, 60);
    out.push([f.promotionid ?? "", desc, start, end, kind, q, mx, value, basket, club, codes]);
  }
  return out;
}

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

/** Store id and timestamp from a standard file name, e.g. PriceFull7290055700007-0123-202612130300.gz */
export function parseFileName(name: string): { kind: string; storeId: string | null; stamp: string } | null {
  const m = name.match(/^(PriceFull|PromoFull|StoresFull|Stores|Price|Promo)(\d{13})[-_](.*?)(\d{12})(?:\.\w+)*$/i);
  if (!m) return null;
  const middle = m[3].split(/[-_]/).filter(Boolean);
  return { kind: m[1].toLowerCase(), storeId: middle.length ? middle[middle.length - 1] : null, stamp: m[4] };
}
