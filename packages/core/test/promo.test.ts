import { test } from "node:test";
import assert from "node:assert/strict";
import { applyPromos, promoSaving, validOn, type FeedPromo } from "../src/promo.ts";
import { quoteBasket, type QuoteStore } from "../src/quote.ts";
import type { BasketItem, FeedItem } from "../src/models.ts";

const P = (o: Partial<FeedPromo> & Pick<FeedPromo, "codes">): FeedPromo => ({
  id: "p", desc: "promo", start: "2026-12-01T00:00", end: "2026-12-31T23:59", type: "p", minQty: 1, maxQty: 0, value: 0,
  minBasket: 0, club: false, ...o,
});
const L = (itemId: string, code: string, qty: number, unitPrice: number) => ({ itemId, code, qty, unitPrice });
const day = "2026-12-14";

test("X for Y: 2 for 15 on qty 5 at 10 each saves 2 sets (20 - 15) x 2 = 10", () => {
  const a = promoSaving(P({ codes: ["A"], minQty: 2, value: 15 }), [L("1", "A", 5, 10)]);
  assert.equal(a?.saving, 10);
});

test("mix and match across a group covers the cheapest units first (pessimistic)", () => {
  // 3 for 20: items at 9 and 8, qty 2 + 2 -> one set, cheapest 3 units = 8+8+9 = 25, saving 5
  const a = promoSaving(P({ codes: ["A", "B"], minQty: 3, value: 20 }), [L("1", "A", 2, 9), L("2", "B", 2, 8)]);
  assert.equal(a?.saving, 5);
});

test("max quantity caps the promotion", () => {
  const a = promoSaving(P({ codes: ["A"], minQty: 1, value: 5, maxQty: 2 }), [L("1", "A", 4, 8)]);
  assert.equal(a?.saving, 6); // only 2 units at 5 instead of 8
});

test("percent off", () => {
  const a = promoSaving(P({ codes: ["A"], type: "%", value: 25 }), [L("1", "A", 2, 10)]);
  assert.equal(a?.saving, 5);
});

test("below the minimum quantity there is no promotion", () => {
  assert.equal(promoSaving(P({ codes: ["A"], minQty: 3, value: 20 }), [L("1", "A", 2, 10)]), null);
});

test("QUO-5: a promotion that ends before the delivery day is not applied", () => {
  const p = P({ codes: ["A"], end: "2026-12-13T23:59", value: 5 });
  assert.equal(validOn(p, "2026-12-13"), true);
  assert.equal(validOn(p, "2026-12-14"), false);
  assert.equal(applyPromos([p], [L("1", "A", 1, 8)], { day, clubMember: false }).length, 0);
});

test("QUO-5: a promotion that starts after the delivery day is not applied", () => {
  const p = P({ codes: ["A"], start: "2026-12-20T00:00", value: 5 });
  assert.equal(applyPromos([p], [L("1", "A", 1, 8)], { day, clubMember: false }).length, 0);
});

test("QUO-3: club promotions count only for members", () => {
  const p = P({ codes: ["A"], value: 5, club: true });
  assert.equal(applyPromos([p], [L("1", "A", 1, 8)], { day, clubMember: false }).length, 0);
  assert.equal(applyPromos([p], [L("1", "A", 1, 8)], { day, clubMember: true })[0].saving, 3);
});

test("QUO-4: a minimum-basket promotion counts only above the amount after other discounts", () => {
  const big = P({ id: "big", codes: ["B"], value: 30 }); // B 40 -> 30, saves 10
  const gated = P({ id: "g", codes: ["A"], value: 5, minBasket: 45 }); // A 8 -> 5
  const lines = [L("1", "A", 1, 8), L("2", "B", 1, 40)];
  // subtotal 48, after "big" 38 < 45 -> gated not applied
  const r = applyPromos([big, gated], lines, { day, clubMember: false });
  assert.deepEqual(r.map((x) => x.promoId), ["big"]);
  // without "big", 48 >= 45 -> applied
  assert.deepEqual(applyPromos([gated], lines, { day, clubMember: false }).map((x) => x.promoId), ["g"]);
});

test("promotions do not stack: each line takes the best single promotion", () => {
  const a = P({ id: "a", codes: ["A"], value: 7 }); // saves 3
  const b = P({ id: "b", codes: ["A"], type: "%", value: 50 }); // saves 5
  const r = applyPromos([a, b], [L("1", "A", 1, 10)], { day, clubMember: false });
  assert.deepEqual(r.map((x) => x.promoId), ["b"]);
});

// End to end through the quote engine.
const fi = (code: string, price: number): FeedItem => ({ code, name: code, price, qty: null, unit: "", maker: "", weighted: false });
const st = (chainId: string, items: FeedItem[], promos: FeedPromo[] = [], club = false): QuoteStore => ({
  chainId, name: chainId, clubMember: club, terms: { deliveryFee: 30, minOrder: 0 },
  feed: { chainId, storeId: "1", updatedAt: "", items: new Map(items.map((i) => [i.code, i])), promos },
});
const item = (id: string, code: string, qty: number): BasketItem => ({ id, code, name: code, qty, mode: "exact", addedAt: 0 });
const A = "7290000000001", B = "7290000000002";

test("a promotion flips the winner", () => {
  const basket = [item("1", A, 4), item("2", B, 1)];
  const x = st("x", [fi(A, 10), fi(B, 10)]); // 50 + 30 = 80
  const y = st("y", [fi(A, 11), fi(B, 10)], [P({ codes: [A], minQty: 2, value: 15 })]); // A: 2 sets -> 30, + 10 + 30 = 70
  const noPromo = quoteBasket(basket, [x, y]);
  assert.equal(noPromo.winner?.chainId, "x");
  const withPromo = quoteBasket(basket, [x, y], { day });
  assert.equal(withPromo.winner?.chainId, "y");
  const qy = withPromo.stores.find((s) => s.chainId === "y")!;
  assert.equal(qy.total, 70);
  assert.equal(qy.promoSaving, 14);
  assert.equal(qy.lines.find((l) => l.itemId === "1")?.promoDesc, "promo");
});

test("the delivery day decides: the same promotion is ignored after it ends", () => {
  const y = st("y", [fi(A, 10)], [P({ codes: [A], value: 6, end: "2026-12-14T23:59" })]);
  assert.equal(quoteBasket([item("1", A, 1)], [y], { day: "2026-12-14" }).winner?.total, 36);
  assert.equal(quoteBasket([item("1", A, 1)], [y], { day: "2026-12-15" }).winner?.total, 40);
});
