import { test } from "node:test";
import assert from "node:assert/strict";
import vm from "node:vm";
import { adapterFor, preloadFor, SUPPORTED_FILL_CHAINS } from "../src/index.ts";

function sandbox(fetchImpl: (url: string, opts: any) => Promise<any>) {
  const posted: any[] = [];
  const win: any = {
    ReactNativeWebView: { postMessage: (s: string) => posted.push(JSON.parse(s)) },
    localStorage: { length: 0, key: () => null, getItem: () => null },
  };
  const ctx: any = {
    window: win, fetch: fetchImpl, setTimeout: (f: () => void) => f(), Promise, JSON, String, Number, Math, Date, Object, Array, RegExp, Error,
    URLSearchParams, document: { querySelector: () => null }, XMLHttpRequest: function () {},
  };
  ctx.XMLHttpRequest.prototype = { open() {}, send() {}, setRequestHeader() {} };
  win.fetch = fetchImpl;
  vm.createContext(ctx);
  return { ctx, win, posted };
}

test("every script is valid JavaScript", () => {
  for (const chain of SUPPORTED_FILL_CHAINS) {
    assert.doesNotThrow(() => new vm.Script(adapterFor(chain)!), chain);
    assert.doesNotThrow(() => new vm.Script(preloadFor(chain)), chain);
  }
});

test("no checkout, payment or order-submit endpoint appears in any site script (rule 1)", () => {
  for (const chain of SUPPORTED_FILL_CHAINS) {
    const src = adapterFor(chain)! + preloadFor(chain);
    // Remove the runtime's own block-list regex before scanning.
    const scanned = src.replace(/var BLOCK = \/.*\/i;/, "");
    for (const bad of [/\/checkout/i, /placeOrder/i, /\/payment/i, /submitOrder/i, /\/order\/(confirm|submit)/i, /creditcard/i]) {
      assert.equal(bad.test(scanned), false, `${chain} mentions ${bad}`);
    }
  }
});

test("the runtime refuses paths outside the chain allowlist", async () => {
  const calls: string[] = [];
  const { ctx, posted } = sandbox(async (url) => {
    calls.push(url);
    return { ok: true, status: 200, text: async () => "true", json: async () => ({ results: [] }), headers: { get: () => "application/json" } };
  });
  vm.runInContext(adapterFor("shufersal")!, ctx);
  assert.equal(posted[0].type, "adapter");
  const rt = ctx.window.__saliRuntime;
  await assert.rejects(rt.call("/online/he/checkout/multi/delivery"), /blocked-path/);
  await assert.rejects(rt.call("/online/he/my-account/address"), /blocked-path/);
  await assert.rejects(rt.call("https://evil.example/online/he/search/results"), /blocked-path/);
  await rt.call("/online/he/search/results?q=1:relevance");
  assert.deepEqual(calls, ["/online/he/search/results?q=1:relevance"]);
});

test("shufersal fill adds only what the cart lacks, by product code P_<barcode>", async () => {
  const calls: { url: string; body?: string }[] = [];
  const { ctx, posted } = sandbox(async (url, opts) => {
    calls.push({ url, body: opts?.body });
    if (url.includes("/cart/load")) return { ok: true, status: 200, text: async () => "<html></html>", headers: { get: () => "text/html" } };
    if (url.includes("/search/results"))
      return {
        ok: true, status: 200, headers: { get: () => "application/json" },
        json: async () => ({ results: [{ code: "P_7290000000001", sku: "7290000000001", name: "x", price: { value: 5 }, sellingMethod: { code: "BY_UNIT" }, stock: { stockLevelStatus: { code: "inStock" } } }] }),
      };
    return { ok: true, status: 200, text: async () => "", headers: { get: () => "text/html" } };
  });
  ctx.DOMParser = function () { this.parseFromString = () => ({ querySelectorAll: () => [] , querySelector: () => null }); };
  vm.runInContext(adapterFor("shufersal")!, ctx);
  ctx.window.__sali.cmd({ id: 1, op: "fill", args: { items: [{ id: "a", code: "7290000000001", qty: 2 }, { id: "b", code: "7299999999999", qty: 1 }] } });
  await new Promise((r) => setImmediate(r));
  for (let i = 0; i < 20 && !posted.some((m) => m.type === "result" || m.type === "error"); i++) await new Promise((r) => setImmediate(r));
  const items = posted.filter((m) => m.type === "item");
  assert.equal(items.find((m) => m.itemId === "a")?.status, "added");
  assert.equal(items.find((m) => m.itemId === "b")?.status, "missing"); // never guess a product from a loose search hit
  const add = calls.find((c) => c.url.includes("/cart/addGrid"));
  assert.ok(add && JSON.parse(add.body!)[0].productCode === "P_7290000000001" && JSON.parse(add.body!)[0].quantity === 2);
});
