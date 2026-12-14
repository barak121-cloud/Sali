import { test } from "node:test";
import assert from "node:assert/strict";
import { basketFromCart } from "../src/basketSync.ts";
import type { BasketItem } from "../src/models.ts";

const item = (id: string, code: string, qty: number, extra: Partial<BasketItem> = {}): BasketItem => ({ id, code, name: id, qty, mode: "exact", addedAt: 1, ...extra });

test("the site's cart becomes the basket: quantities follow, new lines are added, missing ones go to 0", () => {
  let n = 0;
  const prev = [item("milk", "7290000056845", 2), item("bread", "x", 1, { mode: "any", sig: "לחם|כוסמין" }), item("eggs", "123", 1)];
  const r = basketFromCart(
    prev,
    [
      { barcode: "7290000056845", name: "חלב", qty: 3 },
      { barcode: "7290011111111", name: "לחם כוסמין קל", qty: 1 },
      { barcode: "7290000066318", name: "במבה", qty: 2 },
    ],
    () => `new${n++}`,
    (code) => (code === "7290011111111" ? "לחם|כוסמין" : undefined),
  );
  assert.deepEqual(r.next.map((p) => [p.id, p.qty]), [["milk", 3], ["bread", 1], ["eggs", 0], ["new0", 2]]);
  assert.deepEqual([r.updated, r.added, r.zeroed], [1, 1, 1]);
  assert.equal(prev[0].qty, 2, "the old basket is untouched (for undo)");
});
