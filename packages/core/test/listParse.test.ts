import { test } from "node:test";
import assert from "node:assert/strict";
import { parseList, candidatesFor, localResolve, fromBot, botPayload, scrubLine } from "../src/listParse.ts";
import { buildCatalog } from "../src/catalog.ts";
import type { FeedItem, StoreFeed, BasketItem } from "../src/models.ts";

test("lines, bullets and quantities", () => {
  const l = parseList("- 2 חלב\n• ביצים L x2\n3. קוטג 5%\nשתי לחם אחיד\nעגבניות 3, במבה\n\n");
  assert.deepEqual(l.map((x) => [x.query, x.qty]), [["חלב", 2], ["ביצים L", 2], ["קוטג 5%", 1], ["לחם אחיד", 2], ["עגבניות", 3], ["במבה", 1]]);
});

test("a percent or a size is not a quantity", () => {
  assert.deepEqual(parseList("חלב 3%").map((x) => [x.query, x.qty]), [["חלב 3%", 1]]);
  assert.deepEqual(parseList("1 ליטר חלב").map((x) => x.qty), [1]);
});

const fi = (code: string, name: string, price: number, qty: number, unit: string): FeedItem => ({ code, name, price, qty, unit, maker: "", weighted: false });
const feed = (items: FeedItem[]): StoreFeed => ({ chainId: "x", storeId: "1", updatedAt: "", items: new Map(items.map((i) => [i.code, i])), promos: [] });
const cat = buildCatalog([
  feed([
    fi("7290000000001", "חלב 3% 1 ליטר", 7, 1, "ליטר"),
    fi("7290000000002", "חלב 1% 1 ליטר", 6.8, 1, "ליטר"),
    fi("7290000000003", "קוטג 5% 250 גרם", 5.5, 250, "גרם"),
  ]),
]);

test("one candidate is picked, several are asked, none is reported", () => {
  const c = candidatesFor(cat, parseList("חלב\nקוטג\nאבוקדו"), []);
  assert.equal(localResolve(c[0]).action, "ask");
  assert.equal(localResolve(c[1]).action, "pick");
  assert.equal(localResolve(c[2]).action, "none");
});

test("an item already in the basket is detected", () => {
  const sig = [...cat.types.values()].find((t) => t.label.startsWith("קוטג"))!.sig;
  const basket: BasketItem[] = [{ id: "b", code: "7290000000003", name: "קוטג 5%", qty: 2, mode: "any", sig, addedAt: 0 }];
  const c = candidatesFor(cat, parseList("קוטג"), basket);
  assert.equal(c[0].existing?.id, "b");
});

test("bot answers are validated: unknown ids fall back to local rules", () => {
  const c = candidatesFor(cat, parseList("חלב\nקוטג"), []);
  const r = fromBot(c, { items: [{ i: 0, action: "pick", pick: "c9", qty: 1 }, { i: 1, action: "pick", pick: "c0", qty: 2 }] });
  assert.equal(r[0].action, "ask"); // c9 does not exist
  assert.equal(r[1].action, "pick");
  assert.equal(r[1].qty, 2);
});

test("the bot payload holds list lines, candidate types and basket names only", () => {
  const p = JSON.stringify(botPayload(candidatesFor(cat, parseList("חלב"), []), []));
  assert.ok(!/address|phone|email|כתובת|טלפון/.test(p));
  assert.ok(p.includes("חלב 3% · 1 ליטר"));
});

test("number words count at the end of a line too", () => {
  const r = parseList("במבה שלושה\nשתיים חלב\nקוטג' x3\n- פסטה\n\n");
  assert.deepEqual(r.map((l) => [l.query, l.qty]), [["במבה", 3], ["חלב", 2], ["קוטג'", 3], ["פסטה", 1]]);
});

test("rule 5: phone, email, long numbers and street lines never reach the bot", () => {
  const lines = parseList("חלב 3%\nלהתקשר 054-1234567\nbarak@example.com\nרחוב הרצל 12 דירה 4\nכרטיס 4580 1234 5678 9012\nבמבה");
  const payload = JSON.stringify(botPayload(lines.map((line) => ({ line, types: [] })), []));
  for (const leak of ["054", "1234567", "example.com", "barak@", "הרצל 12", "4580", "9012"]) assert.ok(!payload.includes(leak), leak);
  assert.ok(payload.includes("חלב 3%") && payload.includes("במבה"));
  assert.equal(scrubLine("חלב 3% 1.5 ליטר"), "חלב 3% 1.5 ליטר");
});
