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
  const keep = true;
  const calls: { url: string; body?: string; headers?: any }[] = [];
  const product = (code: string) => ({ code, sku: code.slice(2), name: "x", price: { value: 3.1 }, categoryPrice: { value: 4.9 }, sellingMethod: { code: "BY_UNIT" }, stock: { stockLevelStatus: { code: "inStock" } } });
  const { ctx, posted } = sandbox(async (url, opts) => {
    calls.push({ url, body: opts?.body, headers: opts?.headers });
    if (url.includes("/cart/add?") && keep) { const b = JSON.parse(opts.body); cart[b.productCode] = Number(b.qty); }
    if (url.includes("/cart/update?") && keep) cart.P_41445 = 2;
    if (url.includes("/cart/load")) return { ok: true, status: 200, text: async () => "CART", headers: { get: () => "text/html" } };
    if (url.includes("/search/results")) {
      const q = decodeURIComponent(url.split("q=")[1].split(":")[0]);
      const results = q === "56845" ? [product("P_56845")] : q === "41445" ? [product("P_41445")] : q === "4127077" ? [product("P_4127077")] : [];
      return { ok: true, status: 200, headers: { get: () => "application/json" }, json: async () => ({ results }) };
    }
    return { ok: true, status: 200, text: async () => "", headers: { get: () => "text/html" } };
  });
  // The cart already holds one cottage cheese (entry 0); the basket asks for two. The site's
  // cart reflects every add and update (read again after the fill).
  const cart: Record<string, number> = { P_41445: 1 };
  const lineOf = (code: string, i: number) => ({ getAttribute: (k: string) => ({ "data-product-code": code, "data-entry-qty": String(cart[code]), "data-entry-number": String(i) } as any)[k] });
  ctx.DOMParser = function (this: any) {
    this.parseFromString = (t: string) => ({
      querySelectorAll: (sel: string) => (t === "CART" && sel.includes("data-entry-qty") ? Object.keys(cart).map(lineOf) : []),
      querySelector: () => null,
    });
  };
  ctx.document = { querySelector: () => ({ getAttribute: () => "tok" }) };
  vm.runInContext(adapterFor("shufersal")!, ctx);
  ctx.window.__sali.cmd({ id: 1, op: "fill", args: { items: [
    { id: "a", code: "7290000056845", qty: 2 },
    { id: "b", code: "7299999999999", qty: 1 },
    { id: "c", code: "7290000041445", qty: 2 },
    // 729000 + 7 digits: the site drops "729" and the zeros (checked live, 2026-12-20).
    { id: "d", code: "7290004127077", qty: 1 },
  ] } });
  for (let i = 0; i < 60 && !posted.some((m) => m.type === "result" || m.type === "error"); i++) await new Promise((r) => setImmediate(r));
  const items = posted.filter((m) => m.type === "item");
  assert.equal(items.find((m) => m.itemId === "a")?.status, "added");
  assert.equal(items.find((m) => m.itemId === "b")?.status, "missing"); // never guess a product from a loose search hit
  assert.equal(items.find((m) => m.itemId === "c")?.status, "added");
  assert.equal(items.find((m) => m.itemId === "d")?.status, "added");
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

test("shufersal: a 200 that kept nothing (a visitor, an ended session) is reported, not counted as added", async () => {
  const product = { code: "P_56845", sku: "56845", name: "x", price: { value: 3.1 }, sellingMethod: { code: "BY_UNIT" }, stock: { stockLevelStatus: { code: "inStock" } } };
  const { ctx, posted } = sandbox(async (url) => {
    if (url.includes("/search/results")) return { ok: true, status: 200, headers: { get: () => "application/json" }, json: async () => ({ results: [product] }) };
    return { ok: true, status: 200, text: async () => "EMPTY", headers: { get: () => "text/html" } };
  });
  ctx.DOMParser = function (this: any) { this.parseFromString = () => ({ querySelectorAll: () => [], querySelector: () => null }); };
  ctx.document = { querySelector: () => ({ getAttribute: () => "tok" }) };
  vm.runInContext(adapterFor("shufersal")!, ctx);
  ctx.window.__sali.cmd({ id: 2, op: "fill", args: { items: [{ id: "a", code: "7290000056845", qty: 1 }] } });
  for (let i = 0; i < 80 && !posted.some((m) => m.type === "result" || m.type === "error"); i++) await new Promise((r) => setImmediate(r));
  const res = posted.find((m) => m.type === "result").result;
  assert.equal(res.added, 0);
  assert.equal(res.notKept, true);
  assert.ok(posted.some((m) => m.type === "item" && m.itemId === "a" && m.status === "error" && m.error === "not-in-cart"));
});

// ---- Rami Levy: the cart is the site's own Vuex store; Sali commits to it like the site's "+" button.
function rlSandbox(opts: { items?: any[]; status?: number; catalog?: any[]; noStore?: boolean }) {
  const calls: { url: string; body?: any }[] = [];
  const commits: { type: string; payload: any }[] = [];
  const { ctx, win, posted } = sandbox(async (url, o) => {
    calls.push({ url, body: o?.body ? JSON.parse(o.body) : undefined });
    const status = opts.status ?? 200;
    const json = { data: opts.catalog ?? [] };
    return { ok: status < 400, status, headers: { get: () => "application/json" }, json: async () => json, text: async () => JSON.stringify(json) };
  });
  const state = { cart: { items: [...(opts.items ?? [])], price: 12.3, storeId: 207, loadingCart: false }, authuser: { user: { id: 1 } } };
  if (!opts.noStore) {
    win.$nuxt = { $store: { state, commit: (type: string, payload: any) => {
      commits.push({ type, payload });
      if (type === "cart/updateItem") {
        const k = state.cart.items.findIndex((x: any) => x.id === payload.id);
        if (k >= 0) state.cart.items[k] = payload; else state.cart.items.push(payload);
      }
      if (type === "cart/removeItem") state.cart.items = state.cart.items.filter((x: any) => x.id !== payload.id);
    } } };
  }
  vm.runInContext(adapterFor("rami-levy")!, ctx);
  const run = async (op: string, args: any) => {
    const id = Math.floor(Math.random() * 1e9);
    ctx.window.__sali.cmd({ id, op, args });
    for (let i = 0; i < 400 && !posted.some((m) => m.id === id && (m.type === "result" || m.type === "error")); i++) await new Promise((r) => setImmediate(r));
    return { done: posted.find((m) => m.id === id && (m.type === "result" || m.type === "error")), items: posted.filter((m) => m.id === id && m.type === "item") };
  };
  return { calls, commits, state, run };
}
const bamba = { id: 292, barcode: 7290000066318, name: "במבה חטיף בוטנים אסם 80 גרם", price: { price: 4.4 }, prop: { status: 1 } };
const bambaItem = { id: "a", code: "7290000066318", qty: 2, name: "במבה חטיף בוטנים אסם 80 גרם" };

test("rami levy: adds through the site's own store; the user's lines stay exactly as they were", async () => {
  const tomato = { id: 100, name: "עגבניה", amount: 0.75 };
  const delivery = { id: 164854, name: "מחיר משלוח", amount: 1 };
  const t = rlSandbox({ items: [tomato, delivery], catalog: [bamba] });
  const r = await t.run("fill", { items: [bambaItem] });
  assert.equal(r.items[0].status, "added");
  assert.equal(t.commits.length, 1);
  assert.equal(t.commits[0].type, "cart/updateItem");
  assert.equal(t.commits[0].payload.id, 292);
  assert.equal(t.commits[0].payload.amount, 2);
  assert.deepEqual(t.state.cart.items.map((x: any) => [x.id, x.amount]), [[100, 0.75], [164854, 1], [292, 2]]);
  assert.ok(!t.calls.some((c) => c.url.includes("/api/v2/cart")), "never posts the cart itself");
  assert.equal(t.calls[0].body.store, "207", "searches the store the site uses for this user");
});

test("rami levy: enough already in the cart → no change; a name-only match is not added", async () => {
  const a = rlSandbox({ items: [{ id: 292, name: "במבה", amount: 5 }], catalog: [bamba] });
  const r = await a.run("fill", { items: [bambaItem] });
  assert.equal(r.items[0].status, "already");
  assert.equal(a.commits.length, 0);
  const b = rlSandbox({ items: [], catalog: [{ ...bamba, barcode: 7290000099999 }] });
  const r2 = await b.run("fill", { items: [bambaItem] });
  assert.equal(r2.items[0].status, "missing");
  assert.match(r2.items[0].detail, /לפי שם/);
  assert.equal(b.commits.length, 0);
  const q = b.calls[0].body.q;
  assert.ok(!/\d/.test(q) && !/גרם/.test(q), `query without numbers or units: ${q}`);
});

test("rami levy: produce from the price file (7290000000100) is the site's short code 100", async () => {
  const tomato = { id: 2, barcode: 100, name: "עגבניה", price: { price: 6.9 }, prop: { status: 1 } };
  const t = rlSandbox({ items: [], catalog: [tomato] });
  const r = await t.run("fill", { items: [{ id: "t", code: "7290000000100", qty: 1, name: "עגבניה" }] });
  assert.equal(r.items[0].status, "added");
  assert.equal(t.commits[0].payload.id, 2);
});

test("rami levy: no site store → not-ready with no requests; a 403 stops the run", async () => {
  const a = rlSandbox({ noStore: true, catalog: [bamba] });
  const r = await a.run("fill", { items: [bambaItem] });
  assert.equal(r.done.type, "error");
  assert.match(r.done.error, /not-ready/);
  assert.equal(a.calls.length, 0);
  const b = rlSandbox({ items: [], status: 403, catalog: [bamba] });
  const r2 = await b.run("fill", { items: [bambaItem, { ...bambaItem, id: "b" }] });
  assert.equal(r2.done.type, "error");
  assert.match(r2.done.error, /refused/);
  assert.equal(b.calls.length, 1);
});

test("rami levy: substitutes are the same kind; undo removes only that line; readCart makes no request", async () => {
  const meat = { id: 1, barcode: 1, name: "שריר הזרוע קפוא חלק", price: { price: 49.9 }, prop: { status: 1 } };
  const broc = { id: 2, barcode: 2, name: "ברוקולי קפוא בגדים 800 גרם", price: { price: 12.9 }, prop: { status: 1 } };
  const t = rlSandbox({ items: [{ id: 100, name: "עגבניה", amount: 1 }], catalog: [meat, broc] });
  const c = await t.run("candidates", { name: "ברוקולי קפוא · 600 גרם" });
  assert.deepEqual(c.done.result.map((x: any) => x.name), ["ברוקולי קפוא בגדים 800 גרם"]);
  await t.run("addOne", { productCode: "2", qty: 1, raw: broc });
  assert.deepEqual(t.state.cart.items.map((x: any) => x.id), [100, 2]);
  await t.run("removeOne", { productCode: "2" });
  assert.deepEqual(t.state.cart.items.map((x: any) => x.id), [100]);
  const before = t.calls.length;
  const r = await t.run("readCart", {});
  assert.equal(r.done.result.subtotal, 12.3);
  assert.equal(t.calls.length, before);
});

test("substitute ranking: the asked kind first, crumbs of it after", async () => {
  const mk = (id: number, name: string) => ({ id, barcode: id, name, price: { price: 10 }, prop: { status: 1 } });
  const t = rlSandbox({ items: [], catalog: [mk(1, "פירורי לחם כוסמין אורגני"), mk(2, "לחם כוסמין קל 600 גר"), mk(3, "שניצל קפוא"), mk(4, "לחם הארץ כוסמין 100%")] });
  const c = await t.run("candidates", { query: "לחם כוסמין · 700 גרם" });
  assert.deepEqual(c.done.result.map((x: any) => x.name), ["לחם כוסמין קל 600 גר", "לחם הארץ כוסמין 100%", "פירורי לחם כוסמין אורגני"]);
});

test("rami levy: changing a quantity after the fill touches only that line; 0 removes it", async () => {
  const t = rlSandbox({ items: [{ id: 100, name: "עגבניה", amount: 1 }, { id: 292, name: "במבה", amount: 2 }] });
  const a = await t.run("changeQty", { productCode: "292", qty: 4 });
  assert.equal(a.done.result.qty, 4);
  assert.deepEqual(t.state.cart.items.map((x: any) => [x.id, x.amount]), [[100, 1], [292, 4]]);
  await t.run("changeQty", { productCode: "292", qty: 0 });
  assert.deepEqual(t.state.cart.items.map((x: any) => [x.id, x.amount]), [[100, 1]]);
  const e = await t.run("changeQty", { productCode: "999", qty: 1 });
  assert.match(e.done.error, /not-in-cart/);
});

test("every message from the page carries the session nonce the app injected", async () => {
  const { ctx, win, posted } = sandbox(async () => ({ ok: true, status: 200, json: async () => ({}), headers: { get: () => "application/json" } }));
  win.__saliNonce = "n-123";
  vm.runInContext(adapterFor("shufersal")!, ctx);
  win.__sali.cmd({ id: 1, op: "no-such-op", args: {} });
  await new Promise((r) => setImmediate(r));
  assert.ok(posted.length > 0);
  for (const m of posted) assert.equal(m.n, "n-123");
});

// ---- Carrefour: the site's own AngularJS services (its fetch requests meet a bot challenge).
function cfSandbox(opts: { lines?: any[]; catalog?: Record<string, any[]>; area?: boolean; noAngular?: boolean; refuse?: number }) {
  const fetched: string[] = [];
  const { ctx, win, posted } = sandbox(async (url) => { fetched.push(url); return { ok: false, status: 403 }; });
  const requests: any[] = [];
  const cartLines: any[] = [...(opts.lines ?? [])];
  const cart = {
    total: { calculating: false, finalPriceWithTax: 23.2, deliveryCost: { finalPriceWithTax: 35.9 }, serviceFee: 0 },
    getLines: () => cartLines,
    addLine: ({ product, quantity }: any) => {
      const l = cartLines.find((x) => x.type === 1 && x.product.id === product.id);
      if (l) l.quantity += quantity; else cartLines.push({ type: 1, product, quantity });
    },
    removeLine: (l: any) => { const k = cartLines.indexOf(l); if (k >= 0) cartLines.splice(k, 1); },
  };
  const api = {
    request: async (r: any) => {
      requests.push(r);
      if (opts.refuse) throw { status: opts.refuse };
      const f = r.params.filters ? JSON.parse(r.params.filters).must.term.barcode : null;
      return { products: f ? opts.catalog?.[f] ?? [] : opts.catalog?.["q:" + r.params.query] ?? [] };
    },
  };
  const cfg = { retailer: { id: 1540 }, branch: { id: 3007 }, area: opts.area === false ? undefined : "x", branchAreaId: opts.area === false ? undefined : 1 };
  const services: any = { Cart: cart, Api: api, Config: cfg, User: { session: {} } };
  if (!opts.noAngular) win.angular = { element: () => ({ injector: () => ({ has: (n: string) => n in services, get: (n: string) => services[n] }) }) };
  ctx.angular = win.angular;
  vm.runInContext(adapterFor("carrefour")!, ctx);
  const run = async (op: string, args: any = {}) => {
    const id = Math.floor(Math.random() * 1e9);
    ctx.window.__sali.cmd({ id, op, args });
    for (let i = 0; i < 400 && !posted.some((m) => m.id === id && (m.type === "result" || m.type === "error")); i++) await new Promise((r) => setImmediate(r));
    return { done: posted.find((m) => m.id === id && (m.type === "result" || m.type === "error")), items: posted.filter((m) => m.id === id && m.type === "item") };
  };
  return { run, requests, cartLines, fetched, posted };
}
const cfProduct = (id: number, name: string, extra: any = {}) => ({ id, names: { 1: { short: name } }, branch: { regularPrice: 4.9, isOutOfStock: false, isActive: true }, ...extra });

test("carrefour: adds through the site's own cart, keeps the user's lines, makes no request of its own", async () => {
  const mine = { type: 1, product: cfProduct(1, "שלי"), quantity: 3 };
  const fee = { type: 2, product: cfProduct(9, "משלוח אינטרנטי"), quantity: 1 };
  const t = cfSandbox({ lines: [mine, fee], catalog: { "7290000066318": [cfProduct(16383935, "חטיף במבה")], "7290004127077": [cfProduct(16379587, "קוטג")] } });
  const r = await t.run("fill", { items: [
    { id: "a", code: "7290000066318", qty: 2, name: "במבה 80 גרם" },
    { id: "b", code: "7290004127077", qty: 1, name: "קוטג" },
  ] });
  assert.deepEqual(r.items.map((m: any) => m.status), ["added", "added"]);
  assert.deepEqual(t.cartLines.map((l: any) => [l.product.id, l.quantity]), [[1, 3], [9, 1], [16383935, 2], [16379587, 1]]);
  assert.equal(t.fetched.length, 0, "never uses fetch on this site");
  assert.ok(t.requests.every((q) => q.method === "GET" && /^\/v2\/retailers\/1540\/branches\/3007\/products$/.test(q.url)), "only the product list, through the site's client");
  const cartRead = await t.run("readCart");
  assert.deepEqual(cartRead.done.result, { total: 59.1, subtotal: 23.2, count: 3 });
});

test("carrefour: enough in the cart → already; raises a short line by the difference; name-only is not added", async () => {
  const bamba = cfProduct(16383935, "חטיף במבה");
  const t = cfSandbox({ lines: [{ type: 1, product: bamba, quantity: 1 }], catalog: { "7290000066318": [bamba], "q:עגבניה": [cfProduct(5, "עגבניה", { isWeighable: true })] } });
  const r = await t.run("fill", { items: [
    { id: "a", code: "7290000066318", qty: 3, name: "במבה" },
    { id: "t", code: "7290000000100", qty: 1, name: "עגבניה" },
  ] });
  assert.equal(r.items[0].status, "added");
  assert.equal(t.cartLines[0].quantity, 3);
  assert.equal(r.items[1].status, "missing");
  assert.ok(t.requests.some((q) => q.params.filters?.includes('"100"')), "tries the short produce code too");
  const again = await t.run("fill", { items: [{ id: "a", code: "7290000066318", qty: 2, name: "במבה" }] });
  assert.equal(again.items[0].status, "already");
});

test("carrefour: needs a delivery city before a visitor can fill; a refusal stops the run", async () => {
  const noArea = cfSandbox({ area: false });
  assert.deepEqual((await noArea.run("loginState")).done.result, { loggedIn: false, ready: true, canFill: false, needs: "area" });
  const none = cfSandbox({ noAngular: true });
  assert.equal((await none.run("fill", { items: [{ id: "a", code: "1", qty: 1 }] })).done.error, "not-ready");
  const refused = cfSandbox({ refuse: 403 });
  const r = await refused.run("fill", { items: [{ id: "a", code: "7290000066318", qty: 1 }, { id: "b", code: "7290000066319", qty: 1 }] });
  assert.match(r.done.error, /refused 403/);
  assert.equal(r.items.length, 1, "stops at the first refusal");
});

// ---- Victory: the site's API with its own cart session; quantities are set, weighed in 500 g steps.
function viSandbox(opts: { cart?: any[]; hits?: Record<string, any[]>; sid?: string | null; address?: boolean; status?: number }) {
  const calls: { url: string; method: string; body?: any; headers?: any }[] = [];
  let cart = [...(opts.cart ?? [])];
  const { ctx, posted } = sandbox(async (url, o) => {
    calls.push({ url, method: o?.method ?? "GET", body: o?.body ? JSON.parse(o.body) : undefined, headers: o?.headers });
    const status = opts.status ?? 200;
    let data: any = {};
    if (url.includes("/api/web/search?")) {
      const q = decodeURIComponent(url.split("q=")[1].split("&")[0]);
      data = { hits: opts.hits?.[q] ?? [] };
    } else if (url.endsWith("/api/web/cart")) {
      if (o?.method === "PUT") {
        for (const l of JSON.parse(o.body)) {
          const k = cart.findIndex((x) => x.id === l.id);
          if (l.quantity <= 0) { if (k >= 0) cart.splice(k, 1); }
          else if (k >= 0) cart[k] = { ...cart[k], quantity: l.quantity };
          else cart.push({ id: l.id, quantity: l.quantity, isWeight: l.id === "742", name: "x" });
        }
      }
      data = { items: cart, productsTotal: 33.9, total: 69.8 };
    }
    return { ok: status < 400, status, json: async () => ({ status: "ok", data }) };
  });
  const store: Record<string, string> = {};
  if (opts.sid !== null) store["cart-session-id"] = opts.sid ?? "sess-1";
  if (opts.address !== false) store.shipping = "{}";
  ctx.localStorage = { getItem: (k: string) => store[k] ?? null };
  ctx.Event = function (this: any, t: string) { this.type = t; };
  ctx.document = { dispatchEvent: () => true, querySelector: () => null };
  ctx.window.dispatchEvent = () => true;
  vm.runInContext(adapterFor("victory")!, ctx);
  const run = async (op: string, args: any = {}) => {
    const id = Math.floor(Math.random() * 1e9);
    ctx.window.__sali.cmd({ id, op, args });
    for (let i = 0; i < 400 && !posted.some((m) => m.id === id && (m.type === "result" || m.type === "error")); i++) await new Promise((r) => setImmediate(r));
    return { done: posted.find((m) => m.id === id && (m.type === "result" || m.type === "error")), items: posted.filter((m) => m.id === id && m.type === "item") };
  };
  return { run, calls, cart: () => cart };
}
const viHit = (id: string, sku: string, extra: any = {}) => ({ id, sku, name: "x", price: 4.9, inStock: true, isWeight: false, ...extra });

test("victory: sets quantities on the site's cart with its session; produce counts in 500 g steps", async () => {
  const t = viSandbox({
    cart: [{ id: "4933", quantity: 1, isWeight: false, name: "במבה" }],
    hits: { "7290004127077": [viHit("7320", "7290004127077")], "7290000066318": [viHit("4933", "7290000066318")], "7290000002036": [], "2036": [viHit("742", "2036", { isWeight: true })] },
  });
  const r = await t.run("fill", { items: [
    { id: "c", code: "7290004127077", qty: 2, name: "קוטג" },
    { id: "b", code: "7290000066318", qty: 1, name: "במבה" },
    { id: "t", code: "7290000002036", qty: 1.5, name: "עגבנייה" },
  ] });
  assert.deepEqual(r.items.map((m: any) => m.status), ["added", "already", "added"]);
  const puts = t.calls.filter((c) => c.method === "PUT");
  assert.deepEqual(puts.map((p) => p.body), [[{ id: "7320", quantity: 2 }], [{ id: "742", quantity: 3 }]]);
  assert.ok(t.calls.every((c) => c.url.startsWith("https://api.victoryonline.co.il/api/web/")));
  assert.ok(t.calls.filter((c) => c.url.endsWith("/cart")).every((c) => c.headers["Cart-Session-Id"] === "sess-1"));
  assert.deepEqual((await t.run("readCart")).done.result, { total: 69.8, subtotal: 33.9, count: 3 });
});

test("victory: no address on the site → cannot fill yet; a refusal stops the run; 0 removes a line", async () => {
  const none = viSandbox({ sid: null, address: false });
  assert.deepEqual((await none.run("loginState")).done.result, { loggedIn: false, ready: true, canFill: false, needs: "address" });
  assert.equal((await none.run("fill", { items: [{ id: "a", code: "1", qty: 1 }] })).done.error, "not-ready");
  const refused = viSandbox({ status: 429 });
  assert.match((await refused.run("fill", { items: [{ id: "a", code: "1", qty: 1 }] })).done.error, /refused 429/);
  const t = viSandbox({ cart: [{ id: "4933", quantity: 1, isWeight: false, name: "במבה" }] });
  const r = await t.run("removeOne", { productCode: "4933" });
  assert.deepEqual(r.done.result, { ok: true });
  assert.equal(t.cart().length, 0);
});
