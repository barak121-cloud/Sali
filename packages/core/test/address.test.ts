import { test } from "node:test";
import assert from "node:assert/strict";
import { addressFromGeocode, addressProblem, editAddress, formatAddress, navLinks, type DeliveryAddress } from "../src/address.ts";
import { botContext } from "../src/bot.ts";

const home: DeliveryAddress = { city: "לוד", street: "הרצל", number: "5", floor: "2", apartment: "7", source: "gps", lat: 31.95, lon: 34.89 };

test("format and check", () => {
  assert.equal(formatAddress(home), "הרצל 5, לוד");
  assert.equal(formatAddress(home, true), "הרצל 5, קומה 2, דירה 7, לוד");
  assert.equal(addressProblem(home), null);
  assert.equal(addressProblem({ ...home, number: "" }), "חסר מספר בית");
  assert.equal(addressProblem({ ...home, city: " " }), "חסרה עיר");
});

test("navigation links carry the written address only, never the GPS point", () => {
  const { waze, google } = navLinks(home);
  assert.ok(waze.startsWith("https://waze.com/ul?q="));
  assert.ok(google.startsWith("https://www.google.com/maps/search/?api=1&query="));
  assert.equal(decodeURIComponent(waze.split("q=")[1].split("&")[0]), "הרצל 5, לוד, ישראל");
  assert.ok(!waze.includes("31.95") && !google.includes("34.89"));
});

test("Android geocoder results: street in name, city in subregion", () => {
  assert.deepEqual(addressFromGeocode({ street: "הרצל", streetNumber: "5", city: "לוד" }), { city: "לוד", street: "הרצל", number: "5" });
  assert.deepEqual(addressFromGeocode({ name: "שדרות ירושלים 12א", subregion: "לוד" }), { city: "לוד", street: "שדרות ירושלים", number: "12א" });
  assert.deepEqual(addressFromGeocode({ street: "הרצל", name: "הרצל 9", district: "מחוז המרכז" }), { city: "מחוז המרכז", street: "הרצל", number: "9" });
});

test("editing the street drops the GPS point; editing the floor keeps it", () => {
  const a = editAddress(home, { floor: "3" });
  assert.equal(a.lat, 31.95);
  assert.equal(a.source, "gps");
  const b = editAddress(home, { street: "ויצמן" });
  assert.equal(b.lat, undefined);
  assert.equal(b.source, "manual");
  assert.equal(editAddress({ ...home, confirmedAt: 1 }, { floor: "4" }).confirmedAt, undefined);
});

test("the bot context never holds the address", () => {
  const ctx = JSON.stringify(botContext({ basket: [], quote: null, memory: { notes: [], approvedSubs: {} }, deliveryDay: "2026-12-15" }));
  assert.ok(!ctx.includes("הרצל") && !ctx.includes("לוד"));
});
