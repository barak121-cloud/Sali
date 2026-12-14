// "Save the site's cart as my basket": after the user corrects a cart on the chain's site,
// Sali's basket follows it, so the next fill is immediate. Nothing is deleted: a basket item
// that is not in the cart gets quantity 0 ("not this week", BAS-2), and the old basket is
// returned for undo.
import type { BasketItem } from "./models.ts";

export interface CartLine {
  barcode: string;
  name: string;
  qty: number;
}

export interface BasketSyncResult {
  next: BasketItem[];
  updated: number;
  added: number;
  zeroed: number;
}

/**
 * @param sigOf product type of a barcode (catalog), so a cart line can match a "no brand" item.
 */
export function basketFromCart(
  prev: BasketItem[],
  lines: CartLine[],
  newId: () => string,
  sigOf: (code: string) => string | undefined = () => undefined,
  now = Date.now(),
): BasketSyncResult {
  const used = new Set<string>();
  const next = prev.map((p) => ({ ...p }));
  let updated = 0;
  let added = 0;
  for (const l of lines) {
    if (!l.barcode || !(l.qty > 0)) continue;
    let hit = next.find((p) => !used.has(p.id) && p.code === l.barcode);
    if (!hit) {
      const sig = sigOf(l.barcode);
      if (sig) hit = next.find((p) => !used.has(p.id) && p.mode === "any" && p.sig === sig);
    }
    if (hit) {
      used.add(hit.id);
      if (hit.qty !== l.qty) {
        hit.qty = l.qty;
        updated++;
      }
      continue;
    }
    const item: BasketItem = { id: newId(), code: l.barcode, name: l.name || l.barcode, qty: l.qty, mode: "exact", addedAt: now };
    next.push(item);
    used.add(item.id);
    added++;
  }
  let zeroed = 0;
  for (const p of next) {
    if (!used.has(p.id) && p.qty > 0) {
      p.qty = 0;
      zeroed++;
    }
  }
  return { next, updated, added, zeroed };
}
