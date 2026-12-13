import { test } from "node:test";
import assert from "node:assert/strict";
import { buildCatalog, nameSize, searchTypes, typeOf } from "../src/catalog.ts";
import { quoteBasket } from "../src/quote.ts";
import type { BasketItem, FeedItem, StoreFeed } from "../src/models.ts";

const fi = (code: string, name: string, price: number, qty: number | null, unit: string, maker = ""): FeedItem => ({
  code, name, price, qty, unit, maker, weighted: false,
});
const feed = (chainId: string, items: FeedItem[]): StoreFeed => ({
  chainId, storeId: "1", updatedAt: "", items: new Map(items.map((i) => [i.code, i])), promos: [],
});

const rl = feed("rami-levy", [
  fi("7290004131074", "חלב תנובה 3% שומן 1 ל' קרטון בד\"צ", 7.2, 1, "ליטר", "תנובה"),
  fi("7290001794852", "חלב טרי 3% 1 ליטר רמי לוי", 7.1, 1, "ליטר"),
  fi("7290000042435", "חלב תנובה 1% 1 לי", 6.8, 1, "ליטר", "תנובה"),
  fi("7290000066660", "חלב 3% טרה 2 ליטר", 14.5, 2, "ליטר", "טרה"),
  fi("7290000088880", "ריטר חלב שקדים 100 גרם", 9.9, 100, "גרם", "ריטר"),
  fi("7290000099990", "שוקולד חלב עלית 100 גרם", 6, 100, "גרם", "עלית"),
]);
const sh = feed("shufersal", [
  fi("7290004131074", "חלב בקרטון 3% שומן 1 ל", 7.35, 1, "ליטר"),
  fi("7290000042015", "חלב 3% מהדרין שקית 1 ל", 6.41, 1, "ליטר"),
  fi("7290000042411", "חלב בקבוק 3% יטבתה 1 ל", 7.35, 1, "ליטר"),
]);

test("brand, packaging and kosher words do not split a type", () => {
  const cat = buildCatalog([rl, sh]);
  const hits = searchTypes(cat, "חלב");
  const milk3 = hits.find((h) => h.type.label === "חלב 3% · 1 ליטר");
  assert.ok(milk3, hits.map((h) => h.type.label).join(" | "));
  assert.equal(milk3!.type.products.length, 4);
  assert.deepEqual(milk3!.type.minPrice, { "rami-levy": 7.1, shufersal: 6.41 });
});

test("types whose names start with the word come first, alphabetically, then size", () => {
  const cat = buildCatalog([rl, sh]);
  const labels = searchTypes(cat, "חלב").map((h) => `${h.exactHead ? "*" : ""}${h.type.label}`);
  assert.deepEqual(labels.slice(0, 3), ["*חלב 1% · 1 ליטר", "*חלב 3% · 1 ליטר", "*חלב 3% · 2 ליטר"]);
  assert.ok(labels.every((l, i) => !l.startsWith("*") || labels.slice(0, i).every((x) => x.startsWith("*"))));
});

test("sizes from the name when the file says one unit", () => {
  assert.deepEqual(nameSize("ביצים 12 יח L"), { unit: "u", value: 12 });
  assert.deepEqual(nameSize("חלב נטול לקטוז 1 ל' קרטון"), { unit: "ml", value: 1000 });
  assert.equal(typeOf(fi("1", "ביצים 12 יח גדול L", 14, 1, "יח'"), new Set()).label, "ביצים L · 12 יח׳");
});

test("no brand preference: the quote takes the cheapest product of the type in each store", () => {
  const cat = buildCatalog([rl, sh]);
  const sig = searchTypes(cat, "חלב 3%").find((h) => h.type.label === "חלב 3% · 1 ליטר")!.type.sig;
  const basket: BasketItem[] = [{ id: "m", code: "7290004131074", name: "חלב 3%", qty: 2, mode: "any", sig, addedAt: 0 }];
  const stores = [rl, sh].map((f) => ({ chainId: f.chainId, name: f.chainId, feed: f, terms: { deliveryFee: 0, minOrder: 0 }, typeItems: cat.byStore.get(f.chainId) }));
  const q = quoteBasket(basket, stores);
  const line = (c: string) => q.stores.find((s) => s.chainId === c)!.lines[0];
  assert.equal(line("shufersal").match?.code, "7290000042015");
  assert.equal(line("shufersal").amount, 12.82);
  assert.equal(line("rami-levy").match?.code, "7290001794852");
  // The same item in exact mode stays with the chosen product.
  const exact = quoteBasket([{ ...basket[0], mode: "exact" }], stores);
  assert.equal(exact.stores.find((s) => s.chainId === "shufersal")!.lines[0].match?.code, "7290004131074");
});
