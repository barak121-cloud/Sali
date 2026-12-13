// Product types and "no brand preference" (M3, first version).
// A type is: head word + meaningful variant words + fat/percent + pack size, without brand,
// packaging or kosher marks. "חלב תנובה 3% שומן 1 ל' קרטון" and "חלב בקבוק 3% יטבתה 1 ל"
// are both the type "חלב 3% · 1 ליטר". Choosing the type with no brand preference lets the
// quote take the cheapest product of that type in each store.
import { isSharedBarcode } from "./feed.ts";
import type { FeedItem, StoreFeed } from "./models.ts";
import { normalize } from "./search.ts";

/** Words that change what the product is. Everything else that is not brand/size/noise is ignored for grouping. */
const VARIANT = new Set(
  (
    "עמיד דל לקטוז ללא מרוכז ממותק מועשר אורגני אורגנית סויה שקדים שיבולת אורז קוקוס קל לייט דיאט זירו סוכר מלח " +
    "מלא מלאה רזה רזים חצי שמנת מתוק מתוקה חמוץ חמוצה מעושן מעושנת פרוס פרוסה פרוסות טחון טחונה קפוא קפואה קפואים " +
    "מבושל מבושלת צלוי צלויה מתובל מתובלת חריף חריפה וניל שוקולד מריר חלב לבן תות בננה לימון מנטה פיסטוק קפה " +
    "שום בצל עגבניות צילי דבש קינמון אגוזים לוז בוטנים גלוטן פרוביוטי ביו יווני כבש עיזים בקר עוף הודו טונה סלמון " +
    "ירקות פירות תפוח תפוחים אפרסק משמש ענבים תפוז אשכולית פטל דובדבן אוכמניות מנגו אננס רימון תמרים צימוקים " +
    "בשמן במים ברוטב כתוש קצוץ שלם שלמים פילה חזה כרעיים שוקיים כנפיים טחונה גרוס גרוסה שטוח מלבני עגול " +
    "מחיטה מלאה שיפון כוסמין רב דגנים לבנה צהובה מגורדת מותכת מוצרלה פרמזן צדר עמק בולגרית פטה קוטג שמנת לבישול " +
    "להקצפה חמאה מרגרינה ביצים L M XL S ענק גדול גדולה קטן קטנה בינוני בינונית רגיל רגילה קלאסי קלאסית אומגה חופש אורגניות גדולות לארג"
  )
    .toLowerCase()
    .split(/\s+/),
);

/** Packaging, kosher marks and filler that never change the type. */
const NOISE = new Set(
  (
    "קרטון בקרטון שקית בשקית בקבוק בבקבוק כד בכד פחית בפחית צנצנת מארז מארזי אריזה אריזת חבילה חב יח יחידות יחידה " +
    "בדצ בד\"צ מהדרין כשר כשל\"פ כשלפ לפסח מהדרין בדץ עדה חתם גלאט רבנות מפוסטר הומוגני שומן טרי טריה טריים מקורי " +
    "מבצע חדש חדשה איכות פרימיום מיוחד מיוחדת של עם בטעם בתוספת ו ל ב מ ה"
  ).split(/\s+/),
);

/** Same meaning, one spelling (egg sizes, gender forms). */
const CANON: Record<string, string> = {
  גדול: "l", גדולה: "l", גדולות: "l", לארג: "l", בינוני: "m", בינונית: "m", בנוני: "m", ענק: "xl", קטן: "s", קטנה: "s",
  אורגנית: "אורגני", אורגניות: "אורגני", מתוקה: "מתוק", חמוצה: "חמוץ", מעושנת: "מעושן", פרוסה: "פרוס", פרוסות: "פרוס",
  טחונה: "טחון", קפואה: "קפוא", קפואים: "קפוא", מבושלת: "מבושל", צלויה: "צלוי", מתובלת: "מתובל", חריפה: "חריף",
  מלאה: "מלא", רזים: "רזה", רגילה: "רגיל", קלאסית: "קלאסי", גרוסה: "גרוס", שלמים: "שלם",
};

/** Store brands and chain names that appear inside product names. */
const STORE_BRANDS = new Set("רמי לוי רמילוי שופרסל יש ויקטורי קרפור סלקט o2 greenlife".split(/\s+/));

const UNIT_RE = /^(\d+(?:\.\d+)?)?(ל|לי|ליטר|ליט|מל|מ"ל|מיליליטר|גר|גרם|ג|ק"ג|קג|קילו|קילוגרם|יח'?|יחידות|מטר|מ)$/;

export interface Size {
  unit: "ml" | "g" | "u" | "kg-price";
  value: number;
}

export function sizeOf(item: FeedItem): Size | null {
  if (item.weighted) return { unit: "kg-price", value: 1 };
  const q = item.qty ?? 0;
  if (!(q > 0)) return null;
  const u = item.unit.replace(/["'׳״]/g, "");
  if (/^(גרם|גר|ג)$/.test(u)) return { unit: "g", value: q };
  if (/^(קג|קילוגרם|קילו)$/.test(u)) return { unit: "g", value: q * 1000 };
  if (/^(מל|מיליליטר)$/.test(u)) return { unit: "ml", value: q };
  if (/^(ליטר|ל)$/.test(u)) return { unit: "ml", value: q * 1000 };
  if (/^(יח|יחידות|יחידה)$/.test(u)) return { unit: "u", value: q };
  return null;
}

export function sizeLabel(s: Size | null): string {
  if (!s) return "";
  if (s.unit === "kg-price") return "לק״ג";
  const v = Math.round(s.value * 100) / 100;
  if (s.unit === "ml") return v >= 1000 ? `${v / 1000} ליטר` : `${v} מ״ל`;
  if (s.unit === "g") return v >= 1000 ? `${v / 1000} ק״ג` : `${v} גרם`;
  return v === 1 ? "יחידה" : `${v} יח׳`;
}

/** Pack size from the product name, when the file does not give a useful one. */
export function nameSize(name: string): Size | null {
  const t = normalize(name.replace(/([A-Za-zÀ-ɏא-ת])(\d)/g, "$1 $2").replace(/(\d)([A-Za-zÀ-ɏא-ת])/g, "$1 $2"));
  const m = t.match(/(\d+(?:\.\d+)?)\s*(יחידות|יח|י|ליטר|לי|ל|מל|גרם|גר|ג|קג|קילו)(?=\s|$)/);
  if (!m) return null;
  const v = Number(m[1]);
  if (!(v > 0)) return null;
  const u = m[2];
  if (/^(יחידות|יח|י)$/.test(u)) return v > 1 ? { unit: "u", value: v } : null;
  if (/^(ליטר|לי|ל)$/.test(u)) return { unit: "ml", value: v * 1000 };
  if (u === "מל") return { unit: "ml", value: v };
  if (/^(קג|קילו)$/.test(u)) return { unit: "g", value: v * 1000 };
  return { unit: "g", value: v };
}

export interface TypeInfo {
  sig: string;
  label: string;
  head: string;
}

export function brandTokens(feeds: StoreFeed[]): Set<string> {
  const count = new Map<string, number>();
  for (const f of feeds)
    for (const it of f.items.values())
      for (const t of normalize(it.maker).split(" ")) if (t.length > 1) count.set(t, (count.get(t) ?? 0) + 1);
  const out = new Set(STORE_BRANDS);
  for (const [t, n] of count) if (n >= 2 && !VARIANT.has(t)) out.add(t);
  return out;
}

/** Split glued numbers and words ("מועשר3%" -> "מועשר 3%", "1לי" -> "1 לי"). */
function typeTokens(name: string): string[] {
  return normalize(name.replace(/([A-Za-zÀ-ɏא-ת])(\d)/g, "$1 $2").replace(/(\d%?)([A-Za-zÀ-ɏא-ת])/g, "$1 $2")).split(" ").filter(Boolean);
}

export function typeOf(item: FeedItem, brands: Set<string>): TypeInfo {
  const tokens = typeTokens(item.name);
  const kept: string[] = [];
  const pct: string[] = [];
  for (const t of tokens) {
    if (/^\d+(\.\d+)?%$/.test(t)) {
      pct.push(t);
      continue;
    }
    if (/^\d+(\.\d+)?$/.test(t) || UNIT_RE.test(t) || /^\d+[x*]\d+/.test(t)) continue;
    if (brands.has(t) || NOISE.has(t)) continue;
    kept.push(t);
  }
  const head = kept[0] ?? tokens[0] ?? item.name;
  const variants = [...new Set(kept.slice(1).filter((t) => VARIANT.has(t)).map((t) => CANON[t] ?? t))];
  let size = sizeOf(item);
  // Size written in the name ("ביצים 12 יח L", "1 ל' קרטון") when the file says one unit.
  if ((!size || (size.unit === "u" && size.value === 1)) && !item.weighted) size = nameSize(item.name) ?? size;
  const words = [head, ...variants.map((w) => (/^(l|m|xl|s)$/.test(w) ? w.toUpperCase() : w)), ...pct];
  const sizeKey = size ? `${size.unit}:${Math.round(size.value)}` : "?";
  return { sig: `${words.join(" ")}|${sizeKey}`, label: `${words.join(" ")}${size ? ` · ${sizeLabel(size)}` : ""}`, head };
}

export interface CatalogProduct {
  /** Basket code: barcode, or a chain's internal code with codeChain set. */
  code: string;
  codeChain?: string;
  name: string;
  maker: string;
  prices: Record<string, number>;
}

export interface CatalogType {
  sig: string;
  label: string;
  head: string;
  products: CatalogProduct[];
  /** Cheapest price per store. */
  minPrice: Record<string, number>;
  /** At least one product name starts with the head word (it is that kind of product). */
  headFirst: boolean;
}

export interface Catalog {
  types: Map<string, CatalogType>;
  /** chainId -> sig -> items of that type in that store (for the quote). */
  byStore: Map<string, Map<string, FeedItem[]>>;
  /** Normalized search text per type. */
  text: Map<string, string>;
  /** Product key (barcode, or chain:code) -> type sig. */
  productSig: Map<string, string>;
}

const byText = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

/**
 * The catalog is built in steps: the generator yields every few hundred products so the
 * app can build it without freezing the screen (Hermes has no JIT; ~31k products).
 */
export function* catalogSteps(feeds: StoreFeed[], every = 400): Generator<void, Catalog, void> {
  let n = 0;
  const brands = brandTokens(feeds);
  const types = new Map<string, CatalogType>();
  const byStore = new Map<string, Map<string, FeedItem[]>>();
  const productIndex = new Map<string, CatalogProduct>();
  const productSig = new Map<string, string>();
  for (const f of feeds) {
    const storeMap = new Map<string, FeedItem[]>();
    byStore.set(f.chainId, storeMap);
    for (const it of f.items.values()) {
      if (++n % every === 0) yield;
      const shared = isSharedBarcode(it.code);
      const key = shared ? it.code : `${f.chainId}:${it.code}`;
      let p = productIndex.get(key);
      // The same barcode is the same product in every chain, so it keeps the type it got first.
      const t = p ? null : typeOf(it, brands);
      const sig = p ? productSig.get(key)! : t!.sig;
      let ty = types.get(sig);
      if (!ty) {
        const info = t ?? typeOf(it, brands);
        ty = { sig, label: info.label, head: info.head, products: [], minPrice: {}, headFirst: false };
        types.set(sig, ty);
      }
      const bucket = storeMap.get(sig);
      if (bucket) bucket.push(it);
      else storeMap.set(sig, [it]);
      if (!p) {
        p = { code: it.code, codeChain: shared ? undefined : f.chainId, name: it.name, maker: it.maker, prices: {} };
        productIndex.set(key, p);
        productSig.set(key, sig);
        ty.products.push(p);
        if (typeTokens(it.name).filter((x) => !STORE_BRANDS.has(x))[0] === ty.head) ty.headFirst = true;
      }
      if (!p.maker && it.maker) p.maker = it.maker;
      p.prices[f.chainId] = it.price;
      if (ty.minPrice[f.chainId] === undefined || it.price < ty.minPrice[f.chainId]) ty.minPrice[f.chainId] = it.price;
    }
  }
  const text = new Map<string, string>();
  for (const ty of types.values()) {
    if (++n % every === 0) yield;
    text.set(ty.sig, normalize(`${ty.label} ${ty.products.map((p) => `${p.name} ${p.maker}`).join(" ")}`));
    // Plain comparison: Hebrew letters are in alphabet order in Unicode, and Intl collation is slow on the phone.
    ty.products.sort((a, b) => byText(a.maker || a.name, b.maker || b.name) || byText(a.name, b.name));
  }
  return { types, byStore, text, productSig };
}

export function buildCatalog(feeds: StoreFeed[]): Catalog {
  const it = catalogSteps(feeds);
  for (;;) {
    const r = it.next();
    if (r.done) return r.value;
  }
}

/** Builds the catalog without blocking the UI thread for more than a few milliseconds at a time. */
export async function buildCatalogAsync(feeds: StoreFeed[], pause: () => Promise<void> = () => new Promise((r) => setTimeout(r, 0))): Promise<Catalog> {
  const it = catalogSteps(feeds);
  for (;;) {
    const r = it.next();
    if (r.done) return r.value;
    await pause();
  }
}

export interface TypeHit {
  type: CatalogType;
  exactHead: boolean;
}

/**
 * Text search over product types. Every query word must appear (as a word prefix) in the
 * type or one of its products. Types whose head word is exactly the first query word come
 * first; each group is sorted alphabetically.
 */
export function searchTypes(cat: Catalog, query: string, limit = 60): TypeHit[] {
  const terms = normalize(query).split(" ").filter(Boolean);
  if (!terms.length) return [];
  const hits: TypeHit[] = [];
  for (const ty of cat.types.values()) {
    const text = " " + (cat.text.get(ty.sig) ?? "");
    if (!terms.every((t) => text.includes(" " + t))) continue;
    hits.push({ type: ty, exactHead: ty.headFirst && normalize(ty.head) === terms[0] });
  }
  const words = (l: string) => l.split(" · ")[0];
  const sizeNum = (t: CatalogType) => Number(t.sig.split("|")[1]?.split(":")[1] ?? 0);
  hits.sort(
    (a, b) =>
      Number(b.exactHead) - Number(a.exactHead) ||
      byText(words(a.type.label), words(b.type.label)) ||
      sizeNum(a.type) - sizeNum(b.type),
  );
  return hits.slice(0, limit);
}

/** Cheapest item of a type in one store (for "no brand preference" basket items). */
export function cheapestOfType(cat: Catalog | null, chainId: string, sig: string): FeedItem | undefined {
  const list = cat?.byStore.get(chainId)?.get(sig);
  if (!list?.length) return undefined;
  return list.reduce((a, b) => (b.price < a.price ? b : a));
}
