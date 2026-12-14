import { test } from "node:test";
import assert from "node:assert/strict";
import { BOT_TOOLS, botContext, emptyMemory, scrubMessage } from "../src/bot.ts";

test("bot tools are a closed list: nothing for payment, passwords, accounts or the address", () => {
  const names = BOT_TOOLS.map((t) => t.name);
  for (const bad of ["pay", "checkout", "password", "login", "account", "address", "order"]) {
    assert.ok(!names.some((n) => n.includes(bad)), bad);
  }
  // Site actions are proposals only.
  assert.ok(names.includes("propose_cart_fill") && names.includes("propose_save_cart"));
  assert.ok(!names.some((n) => /^(fill|save)_cart$/.test(n)));
});

test("BOT-8: the context carries basket names and quantities, never personal details", () => {
  const memory = { ...emptyMemory(), notes: ["מעדיף תנובה", "הטלפון שלי 054-1234567", "גר ברחוב הרצל 12"] };
  const ctx = JSON.stringify(
    botContext({
      basket: [{ id: "a", code: "7290000056845", name: "חלב 3%", qty: 2, mode: "exact", addedAt: 1 }],
      quote: null,
      memory,
      deliveryDay: "2026-12-15",
    }),
  );
  assert.ok(ctx.includes("חלב 3%") && ctx.includes("מעדיף תנובה"));
  for (const leak of ["054", "1234567", "הרצל 12"]) assert.ok(!ctx.includes(leak), leak);
  assert.ok(!ctx.includes("7290000056845"), "barcodes are not needed by the model");
  const msg = scrubMessage("תוסיף 2 חלב ותתקשר אליי 052-9876543 barak@example.com");
  assert.ok(msg.includes("תוסיף 2 חלב") && !msg.includes("9876543") && !msg.includes("example.com"));
});
