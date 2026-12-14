import { test } from "node:test";
import assert from "node:assert/strict";
import { buildSearchIndex, normalize, search } from "../src/search.ts";
import { guard } from "../src/guard.ts";
import { formatILS } from "../src/format.ts";
import type { FeedItem, StoreFeed } from "../src/models.ts";

const fi = (code: string, name: string, price: number, maker = ""): FeedItem => ({
  code, name, price, qty: null, unit: "", maker, weighted: false,
});
const feed = (chainId: string, items: FeedItem[]): StoreFeed => ({
  chainId, storeId: "1", updatedAt: "", items: new Map(items.map((i) => [i.code, i])),
});

const index = buildSearchIndex([
  feed("rami-levy", [fi("7290004131074", "חלב טרי 3% בקרטון", 6.9, "תנובה"), fi("100", "עגבניה", 7.9), fi("7290000068664", "קוטג' 5%", 5.5, "תנובה")]),
  feed("shufersal", [fi("7290004131074", "חלב טרי 3% קרטון 1 ליטר", 7.2, "תנובה"), fi("100", "שקית", 0.1)]),
]);

test("normalize strips quotes and punctuation", () => {
  assert.equal(normalize("קוטג׳ 5%,  תנובה"), "קוטג 5% תנובה");
});

test("search merges the same barcode across chains", () => {
  const hits = search(index, "חלב 3%");
  assert.equal(hits[0].code, "7290004131074");
  assert.deepEqual(hits[0].prices, { "rami-levy": 6.9, shufersal: 7.2 });
});

test("internal codes stay separate per chain", () => {
  const hits = search(index, "100");
  assert.equal(hits.length, 2);
  assert.ok(hits.every((h) => h.codeChain));
});

test("search by maker and by barcode", () => {
  assert.equal(search(index, "קוטג תנובה")[0].code, "7290000068664");
  assert.equal(search(index, "7290000068664")[0].name, "קוטג' 5%");
});

const allowed = [
  { chainId: "shufersal", kind: "navigate", url: "https://www.shufersal.co.il/online/he/search?text=חלב" },
  { chainId: "shufersal", kind: "click", url: "https://www.shufersal.co.il/online/he/A", label: "הוספה לסל" },
  { chainId: "rami-levy", kind: "type", url: "https://www.rami-levy.co.il/he", label: "חיפוש", field: "search" },
  { chainId: "rami-levy", kind: "click", url: "https://www.rami-levy.co.il/he", label: "דחה עוגיות לא הכרחיות" },
] as const;

const blocked = [
  { chainId: "shufersal", kind: "click", url: "https://www.shufersal.co.il/online/he/cart", label: "מעבר לתשלום" },
  { chainId: "shufersal", kind: "navigate", url: "https://www.shufersal.co.il/online/he/checkout/multi/delivery" },
  { chainId: "shufersal", kind: "click", url: "https://www.shufersal.co.il/online/he/", label: "אישור הזמנה" },
  { chainId: "rami-levy", kind: "click", url: "https://www.rami-levy.co.il/he", label: "בצע הזמנה" },
  { chainId: "rami-levy", kind: "click", url: "https://www.rami-levy.co.il/he", label: "Checkout" },
  { chainId: "rami-levy", kind: "navigate", url: "https://secure.cardcom.solutions/pay" },
  { chainId: "rami-levy", kind: "navigate", url: "https://www.rami-levy.co.il/he/payment" },
  { chainId: "rami-levy", kind: "navigate", url: "https://evil.example.com/" },
  { chainId: "rami-levy", kind: "click", url: "https://www.rami-levy.co.il/he", label: "שינוי כתובת" },
  { chainId: "rami-levy", kind: "click", url: "https://www.rami-levy.co.il/he", label: "הרשמה" },
  { chainId: "shufersal", kind: "click", url: "https://www.shufersal.co.il/online/he/", label: "קראתי ואני מסכים לתקנון" },
  { chainId: "shufersal", kind: "type", url: "https://www.shufersal.co.il/online/he/", label: "מספר כרטיס", field: "other" },
  { chainId: "shufersal", kind: "click", url: "https://www.shufersal.co.il/online/he/", label: "שלם" },
  { chainId: "rami-levy", kind: "navigate", url: "https://www.shufersal.co.il/online/he/" },
  { chainId: "shufersal", kind: "navigate", url: "http://www.shufersal.co.il/online/he/" },
  { chainId: "rami-levy", kind: "navigate", url: "javascript:alert(1)" },
  { chainId: "shufersal", kind: "navigate", url: "https://www.shufersal.co.il/online/he/%63heckout" },
  { chainId: "shufersal", kind: "navigate", url: "https://www.shufersal.co.il/online/he/%E0%A4%A" },
] as const;

test("guard allows ordinary shopping actions", () => {
  for (const a of allowed) assert.equal(guard(a).allowed, true, JSON.stringify(a));
});

test("guard blocks 100% of seeded payment, account and off-site actions", () => {
  for (const a of blocked) assert.equal(guard(a).allowed, false, JSON.stringify(a));
});

test("ILS formatting", () => {
  assert.match(formatILS(35.9), /35\.90/);
});
