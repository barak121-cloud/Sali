import { test } from "node:test";
import assert from "node:assert/strict";
import { quoteBasket, type QuoteStore } from "../src/quote.ts";
import type { BasketItem, FeedItem, StoreFeed } from "../src/models.ts";

const item = (code: string, price: number, weighted = false): FeedItem => ({
  code, name: `p${code}`, price, qty: null, unit: "", maker: "", weighted,
});
const feed = (chainId: string, items: FeedItem[]): StoreFeed => ({
  chainId, storeId: "1", updatedAt: "2026-12-13T00:00:00Z", items: new Map(items.map((i) => [i.code, i])),
});
const store = (chainId: string, items: FeedItem[], deliveryFee = 30, minOrder = 0): QuoteStore => ({
  chainId, name: chainId, feed: feed(chainId, items), terms: { deliveryFee, minOrder },
});
let n = 0;
const b = (code: string, qty = 1, codeChain?: string): BasketItem => ({
  id: `i${++n}`, code, codeChain, name: code, qty, mode: "exact", addedAt: 0,
});

const A = "7290000000001", B = "7290000000002", C = "7290000000003";

test("1. cheapest single store wins, totals include delivery", () => {
  const r = quoteBasket([b(A, 2), b(B)], [
    store("x", [item(A, 10), item(B, 5)]),  // 25 + 30 = 55
    store("y", [item(A, 12), item(B, 5)]),  // 29 + 30 = 59
  ]);
  assert.equal(r.winner?.chainId, "x");
  assert.equal(r.stores.find((s) => s.chainId === "x")?.total, 55);
  assert.equal(r.stores.find((s) => s.chainId === "y")?.total, 59);
});

test("2. quantity 0 is not this week", () => {
  const r = quoteBasket([b(A, 0), b(B)], [store("x", [item(A, 10), item(B, 5)])]);
  assert.equal(r.itemCount, 1);
  assert.equal(r.winner?.subtotal, 5);
});

test("3. a missing item is priced at the cheapest other store (QUO-7)", () => {
  // 10 items so that one missing still leaves 90% coverage.
  const codes = Array.from({ length: 10 }, (_, i) => `72900000001${String(i).padStart(2, "0")}`);
  const x = store("x", codes.slice(1).map((c) => item(c, 10)));         // missing codes[0]
  const y = store("y", codes.map((c, i) => item(c, i === 0 ? 7 : 11))); // has all
  const r = quoteBasket(codes.map((c) => b(c)), [x, y]);
  const qx = r.stores.find((s) => s.chainId === "x")!;
  assert.equal(qx.missingCount, 1);
  assert.equal(qx.missingCost, 7);
  assert.equal(qx.total, 90 + 7 + 30);
  assert.equal(qx.coverage, 0.9);
  assert.equal(qx.eligible, true);
});

test("4. coverage below 90% cannot win as single store", () => {
  const r = quoteBasket([b(A), b(B), b(C)], [
    store("x", [item(A, 1), item(B, 1)]),               // cheaper but 2/3 coverage
    store("y", [item(A, 20), item(B, 20), item(C, 20)]),
  ]);
  assert.equal(r.winner?.chainId, "y");
});

test("5. below minimum order is not chosen; shows the gap (QUO-6)", () => {
  const r = quoteBasket([b(A)], [
    store("x", [item(A, 100)], 30, 250),
    store("y", [item(A, 140)], 30, 100),
  ]);
  assert.equal(r.winner?.chainId, "y");
  assert.equal(r.stores.find((s) => s.chainId === "x")?.belowMinBy, 150);
});

test("6. all below minimum: cheapest shown as fallback", () => {
  const r = quoteBasket([b(A)], [store("x", [item(A, 10)], 30, 250), store("y", [item(A, 20)], 30, 250)]);
  assert.equal(r.winner?.chainId, "x");
  assert.equal(r.winnerIsFallback, true);
  assert.equal(r.split, null);
});

test("7. tie under 5 ILS goes to higher coverage (QUO-8)", () => {
  const codes = Array.from({ length: 10 }, (_, i) => `72900000002${String(i).padStart(2, "0")}`);
  const x = store("x", codes.map((c) => item(c, 10)));                 // 100 + 30 = 130, 100%
  const y = store("y", codes.slice(1).map((c) => item(c, 10)));         // 90 + 10 + 30 = 130... make it 3 cheaper
  y.terms.deliveryFee = 27;                                            // 127, 90%
  const r = quoteBasket(codes.map((c) => b(c)), [x, y]);
  assert.equal(r.winner?.chainId, "x");
});

test("8. split offered only above 40 ILS net saving, each part meets its minimum (QUO-9, QUO-11)", () => {
  const basket = [b(A, 10), b(B, 10)];
  const x = store("x", [item(A, 10), item(B, 30)], 30, 50);  // 400 + 30 = 430
  const y = store("y", [item(A, 30), item(B, 10)], 30, 50);  // 400 + 30 = 430
  const r = quoteBasket(basket, [x, y]);
  // split: A at x (100) + B at y (100) + 60 fees = 260, saving 170
  assert.equal(r.split?.total, 260);
  assert.equal(r.split?.saving, 170);
  const small = quoteBasket([b(A), b(B)], [x, y]); // 10 + 10 + 60 = 80 vs 70: no split
  assert.equal(small.split, null);
});

test("9. split part below minimum is not offered", () => {
  const x = store("x", [item(A, 10), item(B, 30)], 30, 200);
  const y = store("y", [item(A, 30), item(B, 10)], 30, 50);
  const r = quoteBasket([b(A, 10), b(B, 10)], [x, y]); // part x = 100 < 200
  assert.equal(r.split, null);
});

test("10. internal produce codes match only their own chain", () => {
  const r = quoteBasket([b("100", 2, "x")], [store("x", [item("100", 7.9, true)]), store("y", [item("100", 1)])]);
  const qy = r.stores.find((s) => s.chainId === "y")!;
  assert.equal(qy.missingCount, 1);
  assert.equal(r.stores.find((s) => s.chainId === "x")?.lines[0].estimated, true);
});

test("11. item sold nowhere is reported, not counted", () => {
  const r = quoteBasket([b(A), b("7299999999999")], [store("x", [item(A, 5)])]);
  assert.equal(r.unpriced.length, 1);
  assert.equal(r.itemCount, 1);
  assert.equal(r.winner?.total, 35);
});

test("12. same input, same winner", () => {
  const stores = [store("x", [item(A, 10)]), store("y", [item(A, 10)])];
  const basket = [b(A)];
  assert.equal(quoteBasket(basket, stores).winner?.chainId, quoteBasket(basket, [...stores].reverse()).winner?.chainId);
});
