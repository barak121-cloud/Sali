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

test("shufersal maps barcodes to the site's short SKU and adds with the live request format", async () => {
  const calls: { url: string; body?: string; headers?: any }[] = [];
  const product = (code: string) => ({ code, sku: code.slice(2), name: "x", price: { value: 3.1 }, categoryPrice: { value: 4.9 }, sellingMethod: { code: "BY_UNIT" }, stock: { stockLevelStatus: { code: "inStock" } } });
  const { ctx, posted } = sandbox(async (url, opts) => {
    calls.push({ url, body: opts?.body, headers: opts?.headers });
    if (url.includes("/cart/load")) return { ok: true, status: 200, text: async () => "CART", headers: { get: () => "text/html" } };
    if (url.includes("/search/results")) {
      const q = decodeURIComponent(url.split("q=")[1].split(":")[0]);
      const results = q === "56845" ? [product("P_56845")] : q === "41445" ? [product("P_41445")] : [];
      return { ok: true, status: 200, headers: { get: () => "application/json" }, json: async () => ({ results }) };
    }
    return { ok: true, status: 200, text: async () => "", headers: { get: () => "text/html" } };
  });
  // The cart already holds one cottage cheese (entry 0); the basket asks for two.
  const line = { getAttribute: (k: string) => ({ "data-product-code": "P_41445", "data-entry-qty": "1.0", "data-entry-number": "0" } as any)[k] };
  ctx.DOMParser = function (this: any) {
    this.parseFromString = (t: string) => ({
      querySelectorAll: (sel: string) => (t === "CART" && sel.includes("data-entry-qty") ? [line] : []),
      querySelector: () => null,
    });
  };
  ctx.document = { querySelector: () => ({ getAttribute: () => "tok" }) };
  vm.runInContext(adapterFor("shufersal")!, ctx);
  ctx.window.__sali.cmd({ id: 1, op: "fill", args: { items: [
    { id: "a", code: "7290000056845", qty: 2 },
    { id: "b", code: "7299999999999", qty: 1 },
    { id: "c", code: "7290000041445", qty: 2 },
  ] } });
  for (let i = 0; i < 60 && !posted.some((m) => m.type === "result" || m.type === "error"); i++) await new Promise((r) => setImmediate(r));
  const items = posted.filter((m) => m.type === "item");
  assert.equal(items.find((m) => m.itemId === "a")?.status, "added");
  assert.equal(items.find((m) => m.itemId === "b")?.status, "missing"); // never guess a product from a loose search hit
  assert.equal(items.find((m) => m.itemId === "c")?.status, "added");
  assert.ok(calls.some((c) => c.url.includes("q=56845:relevance")), "searches by the short SKU");
  assert.ok(!calls.some((c) => c.url.includes("q=7290000056845")), "does not search the full Israeli barcode first");
  const add = calls.find((c) => c.url.includes("/cart/add?"));
  const body = JSON.parse(add!.body!);
  assert.equal(body.productCode, "P_56845");
  assert.equal(body.productCodePost, "P_56845");
  assert.equal(body.qty, "2");
  assert.equal(add!.headers.CSRFToken, "tok");
  const upd = calls.find((c) => c.url.includes("/cart/update?"));
  assert.ok(upd && upd.url.includes("entryNumber=0") && upd.url.includes("qty=2"), "raises the existing line instead of adding a duplicate");
  assert.ok(upd!.body!.includes("quantity=2") && upd!.body!.includes("CSRFToken=tok"));
  assert.equal(posted.find((m) => m.type === "item" && m.itemId === "a").price, 4.9, "reports the price a non-member pays");
});
