import { test } from "node:test";
import assert from "node:assert/strict";
import { freshByDefault, isInStore, quoteFreshSplit } from "../src/fresh.ts";
import type { QuoteStore } from "../src/quote.ts";
import type { BasketItem, FeedItem, StoreFeed } from "../src/models.ts";

test("fresh by default: produce, meat, fish, bread, anything by weight; packaged versions are not", () => {
  for (const n of ["עגבניות שרי", "מלפפון", "חזה עוף טרי", "פילה סלמון", "לחם כוסמין קל", "בננות", "חלה מתוקה"]) assert.ok(freshByDefault(n), n);
  for (const n of ["אפונה קפואה", "פירורי לחם", "חלב 3%", "במבה", "שימורים תירס", "מרק עוף אבקה"]) assert.ok(!freshByDefault(n), n);
  assert.ok(freshByDefault("משהו", true));
});

test("the user's choice per item wins over the default", () => {
  const base: BasketItem = { id: "1", code: "1", name: "לחם אחיד", qty: 1, mode: "exact", addedAt: 0 };
  assert.equal(isInStore(base), true);
  assert.equal(isInStore({ ...base, inStore: false }), false);
  assert.equal(isInStore({ ...base, name: "במבה", inStore: true }), true);
});

const it = (code: string, price: number): FeedItem => ({ code, name: code, price, qty: null, unit: "", maker: "", weighted: false });
const feed = (chainId: string, items: FeedItem[]): StoreFeed => ({ chainId, storeId: "1", updatedAt: "2026-12-14T00:00:00Z", items: new Map(items.map((i) => [i.code, i])) });
const store = (chainId: string, items: FeedItem[], fee: number): QuoteStore => ({ chainId, name: chainId, feed: feed(chainId, items), terms: { deliveryFee: fee, minOrder: 0 } });

test("split: delivery quotes only the dry items with its fee; in-store parts carry no fee", () => {
  const basket: BasketItem[] = [
    { id: "a", code: "A", name: "במבה", qty: 2, mode: "exact", addedAt: 0 },
    { id: "b", code: "B", name: "עגבניות", qty: 1, mode: "exact", addedAt: 0 },
    { id: "c", code: "C", name: "פסטה", qty: 1, mode: "exact", addedAt: 0, inStore: true },
  ];
  const s = quoteFreshSplit(basket, [store("x", [it("A", 5), it("B", 8), it("C", 6)], 30), store("y", [it("A", 4), it("B", 9), it("C", 7)], 20)]);
  assert.deepEqual(s.deliveryItemIds, ["a"]);
  assert.deepEqual(s.inStoreItemIds, ["b", "c"]);
  assert.equal(s.delivery?.chainId, "y"); // 8 + 20 beats 10 + 30
  assert.equal(s.delivery?.total, 28);
  assert.deepEqual(s.inStore.map((x) => [x.chainId, x.subtotal]), [["x", 14], ["y", 16]]);
});
