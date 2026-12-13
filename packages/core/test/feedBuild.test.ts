import { test } from "node:test";
import assert from "node:assert/strict";
import { bytesToText, compactItemsXml, compactPromosXml, onlineStores, parseFileName, parseStoresXml } from "../src/feedBuild.ts";

const prices = `<?xml version="1.0" encoding="utf-8"?><Root><Items>
<Item><ItemCode>7290000000001</ItemCode><ItemName>חלב  3%</ItemName><ManufacturerName>תנובה</ManufacturerName><Quantity>1</Quantity><UnitQty>ליטר</UnitQty><bIsWeighted>0</bIsWeighted><ItemPrice>7.10</ItemPrice><PriceUpdateDate>2026-12-09</PriceUpdateDate></Item>
<Item><ItemCode>100</ItemCode><ItemName>עגבניה</ItemName><ManufacturerName>לא ידוע</ManufacturerName><bIsWeighted>1</bIsWeighted><ItemPrice>7.9</ItemPrice></Item>
<Item><ItemCode>300</ItemCode><ItemName>בדיקה</ItemName><ItemPrice>0</ItemPrice></Item>
</Items></Root>`;

test("items: same output as build_feed.compact_items", () => {
  assert.deepEqual(compactItemsXml(prices), [
    ["100", "עגבניה", 7.9, null, "", "", 1],
    ["7290000000001", "חלב 3%", 7.1, 1, "ליטר", "תנובה", 0],
  ]);
});

const promos = `<Root><Promotions>
<Promotion><PromotionId>a</PromotionId><PromotionDescription>צלחות 2 יח' ב-19.90 ש&quot;ח</PromotionDescription><PromotionStartDate>2026-12-01</PromotionStartDate><PromotionStartHour>00:00:00</PromotionStartHour><PromotionEndDate>2026-12-31</PromotionEndDate><PromotionEndHour>23:59:00</PromotionEndHour><RewardType>1</RewardType><MinQty>2</MinQty><MaxQty>0</MaxQty><DiscountedPrice>19.9</DiscountedPrice><DiscountedPricePerMida>9.95</DiscountedPricePerMida><AdditionalRestrictions><AdditionalIsCoupon>0</AdditionalIsCoupon><AdditionalGiftCount>0</AdditionalGiftCount></AdditionalRestrictions><PromotionItems><Item><ItemCode>A</ItemCode><IsGiftItem>0</IsGiftItem></Item><Item><ItemCode>Z</ItemCode></Item></PromotionItems><Clubs><ClubId>0</ClubId></Clubs></Promotion>
<Promotion><PromotionId>s</PromotionId><PromotionDescription>25%</PromotionDescription><PromotionStartDateTime>2026-12-01T00:00:00.000</PromotionStartDateTime><PromotionEndDateTime>2026-12-14T02:59:00.000</PromotionEndDateTime><AdditionalIsCoupon>0</AdditionalIsCoupon><PromotionItems><Item><ItemCode>B</ItemCode><RewardType>2</RewardType><MinQty>1.00</MinQty><DiscountRate>25</DiscountRate></Item></PromotionItems><Clubs><ClubId>0 - כלל הלקוחות</ClubId></Clubs></Promotion>
<Promotion><PromotionId>c</PromotionId><PromotionDescription>coupon</PromotionDescription><PromotionEndDateTime>2026-12-30T23:59:00.000</PromotionEndDateTime><AdditionalIsCoupon>1</AdditionalIsCoupon><PromotionItems><Item><ItemCode>B</ItemCode><RewardType>2</RewardType><DiscountRate>100</DiscountRate></Item></PromotionItems></Promotion>
<Promotion><PromotionId>k</PromotionId><PromotionDescription>club</PromotionDescription><PromotionEndDate>2026-12-30</PromotionEndDate><RewardType>1</RewardType><MinQty>1</MinQty><DiscountedPrice>15</DiscountedPrice><PromotionItems><Item><ItemCode>B</ItemCode></Item></PromotionItems><Clubs><ClubId>2</ClubId></Clubs></Promotion>
</Promotions></Root>`;

test("promotions: same rules as build_feed.compact_promos", () => {
  const out = compactPromosXml(promos, new Map([["A", 21.9], ["B", 20]]), "2026-12-13");
  assert.deepEqual(out.map((p) => p[0]), ["a", "s", "k"]);
  assert.deepEqual(out[0], ["a", "צלחות 2 יח' ב-19.90 ש\"ח", "2026-12-01T00:00", "2026-12-31T23:59", "p", 2, 0, 19.9, 0, 0, ["A"]]);
  assert.equal(out[1][3], "2026-12-13T23:59");
  assert.equal(out[1][4], "%");
  assert.equal(out[2][9], 1);
});

test("stores and online store detection", () => {
  const xml = `<Root><Stores><Store><StoreId>1</StoreId><StoreName>לוד</StoreName><StoreType>1</StoreType><City>לוד</City></Store><Store><StoreId>90</StoreId><StoreName>אתר אונליין</StoreName><StoreType>1</StoreType></Store></Stores></Root>`;
  const s = parseStoresXml(xml);
  assert.equal(s.length, 2);
  assert.deepEqual(onlineStores(s).map((x) => x.storeid), ["90"]);
});

test("file names", () => {
  assert.deepEqual(parseFileName("PriceFull7290055700007-0123-202612130300.gz"), { kind: "pricefull", storeId: "0123", stamp: "202612130300" });
  assert.deepEqual(parseFileName("PromoFull7290696200003-001-099-202612130310.xml"), { kind: "promofull", storeId: "099", stamp: "202612130310" });
  assert.equal(parseFileName("Stores7290700100008-202612130000.xml")?.storeId, null);
});

test("UTF-16 and UTF-8 bytes to text", () => {
  const s = "<a>חלב</a>";
  const u16 = new Uint8Array(2 + s.length * 2);
  u16[0] = 0xff; u16[1] = 0xfe;
  for (let i = 0; i < s.length; i++) { u16[2 + i * 2] = s.charCodeAt(i) & 255; u16[3 + i * 2] = s.charCodeAt(i) >> 8; }
  assert.equal(bytesToText(u16), s);
  assert.equal(bytesToText(new TextEncoder().encode(s)), s);
});
