// Guards against the 2026-12-14 freeze: parsing must stay linear and must not use regular
// expressions over whole files (on the phone's engine they were hundreds of times slower).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { ItemsCollector, PromosCollector, TextFeeder } from "../src/feedBuild.ts";

const root = new URL("../../../", import.meta.url);
const HOT_FILES = ["packages/core/src/xmlScan.ts", "packages/core/src/feedBuild.ts", "apps/sali/src/collector/collect.native.ts"];

test("no whole-file regular expressions in the code that reads price files", () => {
  for (const f of HOT_FILES) {
    const src = readFileSync(new URL(f, root), "utf8")
      .split("\n")
      .filter((l) => !l.trim().startsWith("//") && !l.trim().startsWith("*"))
      .join("\n");
    assert.ok(!/\[\\s\\S\]\*\?/.test(src), `${f}: lazy [\\s\\S]*? scan`);
    assert.ok(!/matchAll\(\s*\/<|matchAll\(new RegExp|matchAll\(blockRe|matchAll\(TAG/.test(src), `${f}: matchAll over XML`);
    // The collector must stream files (unzip → text → blocks), never unpack one whole.
    if (f.includes("collect.native")) assert.ok(!/gunzipSync|bytesToText\(/.test(src), `${f}: whole-file unpack`);
  }
});

function promoXml(n: number, codes: string[]): string {
  const parts: string[] = ["<Root><Promotions>"];
  for (let k = 0; k < n; k++) {
    const big = k % 100 === 0 ? 3000 : 1 + (k % 12);
    const items: string[] = [];
    for (let j = 0; j < big; j++) items.push(`<Item><ItemCode>${codes[(k * 31 + j) % codes.length]}</ItemCode><IsGiftItem>0</IsGiftItem></Item>`);
    parts.push(
      `<Promotion><PromotionId>${k}</PromotionId><PromotionDescription>2 ב-20</PromotionDescription><PromotionStartDate>2026-12-01</PromotionStartDate><PromotionEndDate>2026-12-31</PromotionEndDate><RewardType>1</RewardType><MinQty>2</MinQty><DiscountedPrice>20</DiscountedPrice><PromotionItems>${items.join("")}</PromotionItems><Clubs><ClubId>0</ClubId></Clubs></Promotion>`,
    );
  }
  parts.push("</Promotions></Root>");
  return parts.join("");
}

function timeParse(xml: string, prices: Map<string, number>): number {
  const bytes = new TextEncoder().encode(xml);
  const t = performance.now();
  const pc = new PromosCollector(prices, "2026-12-14");
  const f = new TextFeeder(pc);
  for (let i = 0; i < bytes.length; i += 65536) f.push(bytes.subarray(i, i + 65536));
  pc.finish();
  return performance.now() - t;
}

test("promotion parsing grows linearly with the file (4x file < 8x time)", () => {
  const codes = Array.from({ length: 5000 }, (_, i) => String(7290000000000 + i));
  const prices = new Map(codes.map((c) => [c, 10] as [string, number]));
  timeParse(promoXml(200, codes), prices); // warm-up
  const small = timeParse(promoXml(500, codes), prices);
  const big = timeParse(promoXml(2000, codes), prices);
  assert.ok(big < small * 8 + 50, `small ${small.toFixed(0)} ms, big ${big.toFixed(0)} ms`);
});

test("a price file is read in pieces with bounded memory per piece", () => {
  const items = new ItemsCollector();
  const f = new TextFeeder(items);
  const row = (i: number) => `<Item><ItemCode>${7290000000000 + i}</ItemCode><ItemName>מוצר ${i}</ItemName><ItemPrice>9.90</ItemPrice></Item>`;
  for (let i = 0; i < 20000; i++) f.push(new TextEncoder().encode(row(i)));
  assert.equal(items.finish().length, 20000);
  // The scanner never keeps more than the unfinished tail between pieces.
  assert.ok((items.scanner as unknown as { buf: string }).buf.length < 200);
});
