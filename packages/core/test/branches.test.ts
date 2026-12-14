import { test } from "node:test";
import assert from "node:assert/strict";
import { branchesInCity, distanceKm, physicalBranches } from "../src/branches.ts";

const rl = physicalBranches("rami-levy", [
  { storeid: "042", storename: "לוד", storetype: "1", address: "רח' המלאכה 1", city: "7000" },
  { storeid: "039", storename: "מרלוג אינטרנט", storetype: "2", address: "", city: "0" },
  { storeid: "050", storename: "גני אביב", storetype: "1", address: "שד' ירושלים 5", city: "7000" },
  { storeid: "001", storename: "תלפיות", storetype: "1", address: "", city: "3000" },
]);
const sh = physicalBranches("shufersal", [{ storeid: "100", storename: "שופרסל דיל רמלה- לוד", storetype: "1", address: "הרצל 1", city: "8500" }]);

test("online-only stores are not branches", () => {
  assert.deepEqual(rl.map((b) => b.storeId), ["042", "050", "001"]);
});

test("branches in the user's city: by name, then by the settlement code they share", () => {
  const got = branchesInCity([...rl, ...sh], "לוד").map((b) => `${b.chainId}:${b.storeId}`);
  assert.ok(got.includes("rami-levy:042"));
  assert.ok(got.includes("rami-levy:050"), "same code as the Lod branch");
  assert.ok(!got.includes("rami-levy:001"));
  assert.ok(got.includes("shufersal:100"), "the name mentions לוד");
  assert.deepEqual(branchesInCity(rl, ""), []);
});

test("distance", () => {
  const lod = { lat: 31.951, lon: 34.888 };
  const ramla = { lat: 31.929, lon: 34.866 };
  const d = distanceKm(lod, ramla);
  assert.ok(d > 2 && d < 4, String(d));
});
