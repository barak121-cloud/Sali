import { test } from "node:test";
import assert from "node:assert/strict";
import { ItemsCollector, PromosCollector, TextFeeder, bytesToText, bytesToTextAsync, compactItemsXml, compactPromosXml, onlineStores, parseFileName, parseStoresXml, stampToIso } from "../src/feedBuild.ts";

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

// Formats captured live from the three portals on 2026-12-13 (from Israel).
test("parseFileName reads the date-time names used by Victory, Carrefour and Hazi Hinam", () => {
  assert.deepEqual(parseFileName("PriceFull7290696200003-001-097-20261213-052024.gz"), { kind: "pricefull", storeId: "097", stamp: "202612130520" });
  assert.deepEqual(parseFileName("Stores7290696200003-000-20261213060100-060100.gz"), { kind: "stores", storeId: "000", stamp: "202612130601" });
  assert.deepEqual(parseFileName("PriceFull7290055700007-001-471-20261213-121016.gz"), { kind: "pricefull", storeId: "471", stamp: "202612131210" });
  assert.deepEqual(parseFileName("Stores7290055700007-000-20261213-000100.xml"), { kind: "stores", storeId: "000", stamp: "202612130001" });
  assert.deepEqual(parseFileName("  StoresFull7290700100008-000-20261213-001616.gz "), { kind: "storesfull", storeId: "000", stamp: "202612130016" });
  assert.deepEqual(parseFileName("PromoFull7290700100008-000-103-20261213-221426.gz"), { kind: "promofull", storeId: "103", stamp: "202612132214" });
  assert.equal(parseFileName("readme.txt"), null);
});

test("onlineStores puts the real online store first (Victory, Carrefour)", () => {
  const victory = parseStoresXml(`<Root><Stores>
    <Store><StoreID>010</StoreID><StoreType>1</StoreType><StoreName>לוד</StoreName></Store>
    <Store><StoreID>077</StoreID><StoreType>3</StoreType><StoreName>לוד נתב"ג</StoreName></Store>
    <Store><StoreID>097</StoreID><StoreType>2</StoreType><StoreName>אינטרנט</StoreName></Store>
  </Stores></Root>`);
  assert.deepEqual(onlineStores(victory).map((s) => s.storeid), ["097", "077"]);
  const carrefour = parseStoresXml(`<Root><Stores>
    <Store><StoreID>473</StoreID><StoreType>2</StoreType><StoreName>כפר סבא @ קוויק</StoreName></Store>
    <Store><StoreID>471</StoreID><StoreType>2</StoreType><StoreName>קרפור אונליין   כפר סבא @ קרפור (5304)</StoreName></Store>
    <Store><StoreID>100</StoreID><StoreType>1</StoreType><StoreName>קרפור מרקט</StoreName></Store>
  </Stores></Root>`);
  assert.equal(onlineStores(carrefour)[0].storeid, "471");
});

test("Hazi Hinam stores file: closing tags with a space and hex entities", () => {
  const s = parseStoresXml(`<Root><SubChains><SubChain><Stores>
    <Store><StoreID>205</StoreID><StoreType>1</StoreType><StoreName >חצי חינם &#x5D7;&#x5D5;&#x5DC;&#x5D5;&#x5DF;</StoreName ></Store>
    <Store><StoreID>103</StoreID><BikoretNo>4</BikoretNo><StoreType>2</StoreType><StoreName >חצי חינם משלוחים</StoreName ><Address>https://shop.hazi-hinam.co.il/</Address><City></City></Store >
  </Stores></SubChain></SubChains></Root>`);
  assert.equal(s.length, 2);
  assert.equal(s[0].storename, "חצי חינם חולון");
  assert.equal(s[1].storename, "חצי חינם משלוחים");
  assert.equal(onlineStores(s)[0].storeid, "103");
});

test("Carrefour/Hazi Hinam items: ManufactureName and PriceUpdateTime are read", () => {
  const xml = `<Root><Items>
    <Item><PriceUpdateTime>2026-12-13 09:00</PriceUpdateTime><ItemCode>7290000066141</ItemCode><ItemType>1</ItemType><ItemName>ביסלי גריל 70 גרם</ItemName><ManufactureName>אסם</ManufactureName><UnitQty>גרם</UnitQty><Quantity>70.00</Quantity><bIsWeighted>0</bIsWeighted><ItemPrice>4.60</ItemPrice></Item>
    <Item><PriceUpdateTime>2026-12-13 11:00</PriceUpdateTime><ItemCode>7290000066141</ItemCode><ItemName>ביסלי גריל 70 גרם</ItemName><ManufactureName>אסם</ManufactureName><ItemPrice>4.50</ItemPrice></Item>
    <Item><PriceUpdateTime>2026-12-13 09:00</PriceUpdateTime><ItemCode>7290000056845</ItemCode><ItemName>חלב 3% 1.5 ל</ItemName><QtyInPackage>1</QtyInPackage><bIsWeighted>0</bIsWeighted><ItemPrice>11.03</ItemPrice></Item>
  </Items></Root>`;
  const items = compactItemsXml(xml);
  assert.equal(items.length, 2);
  const bisli = items.find((i) => i[0] === "7290000066141")!;
  assert.equal(bisli[2], 4.5); // newest update wins
  assert.equal(bisli[5], "אסם");
  assert.equal(items.find((i) => i[0] === "7290000056845")![2], 11.03); // Victory: no Quantity/maker fields
});

test("Hazi Hinam promotions: <PromotionItem> blocks and reward types 10/11 as N-for-X", () => {
  const xml = `<Root><Promotions>
    <Promotion><PromotionID>1</PromotionID><PromotionDescription>לחמי מחמצת 2 ב 32 ש"ח</PromotionDescription>
      <PromotionStartDateTime>2026-12-01T00:00:00.000</PromotionStartDateTime><PromotionEndDateTime>2026-12-31T23:59:59.000</PromotionEndDateTime>
      <ClubID>0</ClubID><AdditionalIsCoupon>0</AdditionalIsCoupon>
      <PromotionItems><PromotionItem><ItemCode>111</ItemCode><ItemType>1</ItemType><RewardType>10</RewardType><MinQty>2</MinQty><DiscountedPrice>32.00</DiscountedPrice></PromotionItem></PromotionItems></Promotion>
    <Promotion><PromotionID>2</PromotionID><PromotionDescription>תגמול לאתר - מארז 24 סודה</PromotionDescription>
      <PromotionStartDateTime>2026-12-01T00:00:00.000</PromotionStartDateTime><PromotionEndDateTime>2026-12-31T23:59:59.000</PromotionEndDateTime>
      <ClubID>0</ClubID><AdditionalIsCoupon>0</AdditionalIsCoupon>
      <PromotionItems><PromotionItem><ItemCode>222</ItemCode><RewardType>11</RewardType><MinQty>24</MinQty><DiscountedPrice>60.50</DiscountedPrice><DiscountRate>36.98</DiscountRate></PromotionItem></PromotionItems></Promotion>
    <Promotion><PromotionID>3</PromotionID><PromotionDescription>מטליות 1+1</PromotionDescription>
      <PromotionStartDateTime>2026-12-01T00:00:00.000</PromotionStartDateTime><PromotionEndDateTime>2026-12-31T23:59:59.000</PromotionEndDateTime>
      <PromotionItems><PromotionItem><ItemCode>333</ItemCode><RewardType>1</RewardType><MinQty>1</MinQty><DiscountedPrice>0.00</DiscountedPrice><DiscountRate>100</DiscountRate></PromotionItem></PromotionItems></Promotion>
  </Promotions></Root>`;
  const prices = new Map([["111", 20.1], ["222", 4.3], ["333", 9.9]]);
  const promos = compactPromosXml(xml, prices, "2026-12-13");
  assert.equal(promos.length, 2);
  assert.deepEqual(promos.map((p) => [p[0], p[4], p[5], p[7]]), [["1", "p", 2, 32], ["2", "p", 24, 60.5]]);
});

test("a promotion with a fractional MinQty (Victory weight deals) is skipped", () => {
  const xml = `<Root><Promotions><Promotion><PromotionID>9</PromotionID><PromotionDescription>עגבניות 0.25 ק"ג</PromotionDescription>
    <PromotionStartDateTime>2026-12-01T00:00</PromotionStartDateTime><PromotionEndDateTime>2026-12-31T23:59</PromotionEndDateTime>
    <RewardType>1</RewardType><MinQty>0.25</MinQty><DiscountedPrice>2.00</DiscountedPrice>
    <PromotionItems><Item><ItemCode>100</ItemCode></Item></PromotionItems></Promotion></Promotions></Root>`;
  assert.equal(compactPromosXml(xml, new Map([["100", 9.9]]), "2026-12-13").length, 0);
});

test("stampToIso reads file stamps as Israel time, winter and summer", () => {
  assert.equal(stampToIso("202612130520"), "2026-12-13T03:20:00.000Z");
  assert.equal(stampToIso("202607011200"), "2026-07-01T09:00:00.000Z");
  assert.equal(stampToIso("nope"), null);
});

test("streaming collectors give the same rows as whole-file parsing, at any chunk size", () => {
  const map = new Map([["A", 21.9], ["B", 20]]);
  for (const size of [1, 7, 64, 1000]) {
    const items = new ItemsCollector();
    const promosC = new PromosCollector(map, "2026-12-13");
    const fi = new TextFeeder(items);
    const fp = new TextFeeder(promosC);
    const pb = new TextEncoder().encode(prices);
    const mb = new TextEncoder().encode(promos);
    for (let i = 0; i < pb.length; i += size) fi.push(pb.subarray(i, i + size));
    for (let i = 0; i < mb.length; i += size) fp.push(mb.subarray(i, i + size));
    assert.deepEqual(items.finish(), compactItemsXml(prices), `items, chunk ${size}`);
    assert.deepEqual(promosC.finish(), compactPromosXml(promos, map, "2026-12-13"), `promos, chunk ${size}`);
  }
});

test("bytesToTextAsync: same text as bytesToText, UTF-8 characters never split, UTF-16 too", async () => {
  const text = "חלב 3% תנובה ✓ 🍞 ".repeat(500);
  const utf8 = new TextEncoder().encode(text);
  const pause = async () => {};
  assert.equal(await bytesToTextAsync(utf8, pause, 7), bytesToText(utf8));
  assert.equal(await bytesToTextAsync(utf8, pause, 7), text);
  const u16 = new Uint8Array(2 + text.length * 2);
  u16[0] = 0xff;
  u16[1] = 0xfe;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    u16[2 + i * 2] = c & 255;
    u16[3 + i * 2] = c >> 8;
  }
  assert.equal(await bytesToTextAsync(u16, pause, 9), text);
});

test("promotion item codes in any spelling are read (ITEMCODE, attributes, spaces)", () => {
  const map = new Map([["200", 10]]);
  for (const tag of ["<ITEMCODE>200</ITEMCODE>", "<ItemCode >200</ItemCode >", '<ItemCode t="1">200</ItemCode>', "<itemCode>200</itemCode>"]) {
    const xml = `<Root><Promotion><PromotionId>1</PromotionId><PromotionStartDate>2026-12-01</PromotionStartDate><PromotionEndDate>2026-12-31</PromotionEndDate><RewardType>1</RewardType><MinQty>2</MinQty><DiscountedPrice>16</DiscountedPrice><PromotionDescription>2 ב-16</PromotionDescription><PromotionItems><Item>${tag}<IsGiftItem>0</IsGiftItem></Item></PromotionItems></Promotion></Root>`;
    assert.equal(compactPromosXml(xml, map, "2026-12-14").length, 1, tag);
  }
});
