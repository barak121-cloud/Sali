import { test } from "node:test";
import assert from "node:assert/strict";
import { coverageFromCityList, coverageOf, setCoverage, type DeliveryAddress } from "../src/index.ts";

const home: DeliveryAddress = { city: "לוד", street: "הרצל", number: "5", source: "manual" };
const day = 86400_000;

test("answers belong to one address and expire after 30 days (COV-6)", () => {
  const s = setCoverage(null, home, "victory", "yes", "user", 1000);
  assert.equal(coverageOf(s, "victory", home, 1000 + day).status, "yes");
  assert.equal(coverageOf(s, "victory", { ...home, number: "7" }, 1000).status, "unknown");
  assert.equal(coverageOf(s, "victory", home, 1000 + 31 * day).status, "unknown");
  assert.equal(coverageOf(s, "shufersal", home, 1000).status, "unknown");
  assert.equal(coverageOf(s, "victory", null, 1000).status, "unknown");
});

test("a new address starts from scratch; unknown removes an answer", () => {
  let s = setCoverage(null, home, "victory", "no", "user", 1);
  s = setCoverage(s, home, "carrefour", "yes", "area", 2);
  assert.equal(Object.keys(s.chains).length, 2);
  s = setCoverage(s, home, "victory", "unknown", "user", 3);
  assert.deepEqual(Object.keys(s.chains), ["carrefour"]);
  const moved = setCoverage(s, { ...home, city: "רמלה" }, "shufersal", "yes", "user", 4);
  assert.deepEqual(Object.keys(moved.chains), ["shufersal"]);
});

test("the saved answers hold a hash, never the address", () => {
  const s = setCoverage(null, home, "victory", "yes", "user", 1);
  const json = JSON.stringify(s);
  assert.ok(!json.includes("הרצל") && !json.includes("לוד"));
});

test("a published settlements list answers by the city alone (Hazi Hinam has no Lod, 2026-12-20)", () => {
  const list = ["באר יעקב", "רמלה", "ראשון לציון", "תל אביב - יפו", "מודיעין מכבים רעות", ...Array.from({ length: 20 }, (_, i) => `יישוב ${i}`)];
  assert.equal(coverageFromCityList("לוד", list), "no");
  assert.equal(coverageFromCityList("רמלה", list), "yes");
  assert.equal(coverageFromCityList("תל אביב", list), "yes");
  assert.equal(coverageFromCityList("לוד", ["רמלה"]), "unknown", "a list too short is not trusted");
  assert.equal(coverageFromCityList("", list), "unknown");
});
