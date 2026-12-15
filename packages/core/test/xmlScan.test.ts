import { test } from "node:test";
import assert from "node:assert/strict";
import { BlockScanner, TextChunkDecoder, leafFields, leafValue, removeBlocks, scanBlocks } from "../src/xmlScan.ts";

// The regex versions used before 2026-12-14 (too slow on the phone); kept here as the reference.
const TAG = /<([A-Za-z_][\w.-]*)(?:\s[^>]*)?>([^<]*)<\/\1\s*>/g;
const oldLeaf = (b: string) => {
  const out: Record<string, string> = {};
  for (const m of b.matchAll(TAG)) {
    const k = m[1].toLowerCase();
    if (!(k in out)) out[k] = m[2].trim().replace(/&amp;/g, "&");
  }
  return out;
};
const oldBlocks = (x: string, n: string) => [...x.matchAll(new RegExp(`<${n}(?:\\s[^>]*)?>([\\s\\S]*?)</${n}\\s*>`, "gi"))].map((m) => m[1]);

const sample = `<?xml version="1.0"?><Root><Items Count="3">
<Item><ItemCode>1</ItemCode><ItemName>חלב &amp; שוקו</ItemName><Empty></Empty><Self/></Item>
<Item a="1"><ItemCode>2</ItemCode><X><Y>deep</Y></X><StoreName >שם </StoreName ></Item>
<ItemCode>not a block</ItemCode>
<Item><ItemCode>3</ItemCode></Item >
</Items></Root>`;

test("scanBlocks finds the same blocks as the old regex", () => {
  assert.deepEqual(scanBlocks(sample, "Item"), oldBlocks(sample, "Item"));
  assert.equal(scanBlocks(sample, "Item").length, 3);
  assert.equal(scanBlocks(sample.replace(/Item/g, "item"), "Item").length, 3);
});

test("leafFields gives the same fields as the old regex", () => {
  for (const b of scanBlocks(sample, "Item")) assert.deepEqual(leafFields(b), oldLeaf(b));
  assert.equal(leafFields("<A>1</A><A>2</A>").a, "1");
  assert.equal(leafFields("<a>&#x5D0;&#1488;&lt;&gt;&quot;</a>").a, 'אא<>"');
  assert.equal(leafValue("<Item><ItemCode> 72 </ItemCode></Item>", "ItemCode"), "72");
  assert.equal(leafValue("<Item></Item>", "ItemCode"), undefined);
});

test("BlockScanner: blocks cut at every possible place across pieces", () => {
  const want = scanBlocks(sample, "Item");
  for (let size = 1; size <= 40; size++) {
    const got: string[] = [];
    const sc = new BlockScanner("Item", (b) => got.push(b));
    for (let i = 0; i < sample.length; i += size) sc.push(sample.slice(i, i + size));
    sc.end();
    assert.deepEqual(got, want, `piece size ${size}`);
  }
});

test("BlockScanner skips an element that never closes instead of holding the file", () => {
  const got: string[] = [];
  const sc = new BlockScanner("Item", (b) => got.push(b), 50);
  sc.push("<Item><ItemCode>1</ItemCode>" + "x".repeat(100));
  sc.push("<Item><ItemCode>2</ItemCode></Item>");
  assert.equal(sc.skipped, 1);
  assert.deepEqual(got, ["<ItemCode>2</ItemCode>"]);
});

test("removeBlocks removes the element and its content", () => {
  assert.equal(removeBlocks("<P><A>1</A><PromotionItems><Item/></PromotionItems><B>2</B></P>", "PromotionItems"), "<P><A>1</A><B>2</B></P>");
  assert.equal(removeBlocks("<P><A>1</A></P>", "Clubs"), "<P><A>1</A></P>");
});

test("a tag cut at the end does not hide an earlier complete block (any spelling)", () => {
  const got: string[] = [];
  const sc = new BlockScanner("Item", (b) => got.push(b));
  sc.push("<Item><A>1</A></Item><ITEM");
  sc.push("S>");
  sc.end();
  assert.deepEqual(got, ["<A>1</A>"]);
});

for (const native of [true, false])
test(`TextChunkDecoder never splits a character (UTF-8 and UTF-16 with BOM), ${native ? "engine decoder" : "JS fallback"}`, () => {
  TextChunkDecoder.useNative = native;
  const text = "<a>חלב 3% ✓ 🍞</a>".repeat(50);
  const u8 = new Uint8Array([0xef, 0xbb, 0xbf, ...new TextEncoder().encode(text)]);
  const u16 = new Uint8Array(2 + text.length * 2);
  u16[0] = 0xff;
  u16[1] = 0xfe;
  for (let i = 0; i < text.length; i++) {
    u16[2 + 2 * i] = text.charCodeAt(i) & 255;
    u16[3 + 2 * i] = text.charCodeAt(i) >> 8;
  }
  for (const bytes of [u8, u16])
    for (let size = 1; size <= 9; size++) {
      const d = new TextChunkDecoder();
      let out = "";
      for (let i = 0; i < bytes.length; i += size) out += d.push(bytes.subarray(i, i + size));
      assert.equal(out, text, `size ${size}`);
    }
  TextChunkDecoder.useNative = true;
});
