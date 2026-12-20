// Rami Levy online adapter. Checked live on 2026-12-14:
// - the cart lives in the site's own Vuex store ($nuxt.$store, module "cart", items with
//   "amount"), persisted by the site; the site itself syncs it to /api/v2/cart after every
//   change. Posting /api/v2/cart directly only prices a cart: the site's next sync from its own
//   (empty) state wiped it — that was the "filled but empty" bug.
// - so Sali changes the cart the way the site's own "+" button does: commit "cart/updateItem"
//   with the product object and an amount, and "cart/removeItem" to undo a substitute;
// - /api/catalog does not search by barcode: search by name words, match by barcode.
// The hook below only remembers the store id the site uses; no token leaves the page.

/** Runs before the site's code: remembers the headers and cart the site itself sends and gets. */
export const RAMI_LEVY_HOOK = String.raw`
(function () {
  if (window.__saliRlHook) return; window.__saliRlHook = true;
  var mem = window.__saliRl = { auth: null, ecom: null, store: null, supplyAt: null, cart: null, seen: 0 };
  function note(url, headers, body) {
    if (!/\/api\/(catalog|v2\/cart)/.test(String(url))) return;
    mem.seen++;
    try {
      var h = headers || {};
      var get = function (k) { if (h.get) return h.get(k); for (var x in h) if (x.toLowerCase() === k) return h[x]; return null; };
      mem.auth = get('authorization') || mem.auth;
      mem.ecom = get('ecomtoken') || mem.ecom;
      if (body) { var b = JSON.parse(body); if (b.store) mem.store = String(b.store); if (b.supplyAt) mem.supplyAt = b.supplyAt; }
    } catch (e) {}
  }
  function noteCart(url, text) {
    if (!/\/api\/v2\/cart/.test(String(url))) return;
    try { var j = JSON.parse(text); if (Array.isArray(j.items)) mem.cart = j.items.map(function (i) { return { id: String(i.id), q: Number(i.quantity), n: i.name || '' }; }); } catch (e) {}
  }
  var of = window.fetch;
  window.fetch = function (input, init) {
    var url = typeof input === 'string' ? input : (input && input.url);
    try { note(url, (init && init.headers) || (input && input.headers), init && init.body); } catch (e) {}
    return of.apply(this, arguments).then(function (res) {
      try { if (/\/api\/v2\/cart/.test(String(url))) res.clone().text().then(function (t) { noteCart(url, t); }); } catch (e) {}
      return res;
    });
  };
  var oo = XMLHttpRequest.prototype.open, os = XMLHttpRequest.prototype.send, oh = XMLHttpRequest.prototype.setRequestHeader;
  XMLHttpRequest.prototype.open = function (m, u) { this.__u = u; this.__h = {}; return oo.apply(this, arguments); };
  XMLHttpRequest.prototype.setRequestHeader = function (k, v) { try { this.__h[k] = v; } catch (e) {} return oh.apply(this, arguments); };
  XMLHttpRequest.prototype.send = function (b) {
    var x = this;
    try { note(x.__u, x.__h, b); } catch (e) {}
    x.addEventListener('load', function () { try { noteCart(x.__u, x.responseText); } catch (e) {} });
    return os.apply(this, arguments);
  };
})();
true;`;

export const RAMI_LEVY = String.raw`
(function () {
  var rt = window.__saliRuntime;
  var mem = window.__saliRl || {};
  rt.allow = [/^\/api\/catalog$/];
  var DELIVERY = /משלוח/;

  function store() { return window.$nuxt && window.$nuxt.$store && window.$nuxt.$store.state && window.$nuxt.$store.state.cart ? window.$nuxt.$store : null; }
  function storeId() { var st = store(); return String((st && st.state.cart.storeId) || mem.store || 331); }
  function lines() {
    var st = store(), out = {};
    (st ? st.state.cart.items : []).forEach(function (i) {
      if (i && i.id != null && !DELIVERY.test(i.name || '') && !i.is_delivery) out[String(i.id)] = { amount: Number(i.amount) || 0, item: i };
    });
    return out;
  }
  function idle() {
    // Wait while the site is pricing the cart (its own sync after each change).
    var st = store(), n = 0;
    return new Promise(function (res) {
      (function tick() { if (!st || !st.state.cart.loadingCart || n++ > 40) return res(); setTimeout(tick, 150); })();
    });
  }

  function toCandidate(p) {
    var price = p.price && typeof p.price === 'object' ? (p.price.price != null ? p.price.price : p.price.finalPrice) : p.price;
    return { productCode: String(p.id), barcode: p.barcode != null ? String(p.barcode) : '', name: p.name || '', price: rt.num(price),
      inStock: !(p.prop && p.prop.status === 0) && p.isAvailable !== false, raw: p };
  }
  function search(q, size) {
    return rt.call('/api/catalog', { method: 'POST',
      headers: { 'accept': 'application/json, text/plain, */*', 'content-type': 'application/json;charset=UTF-8', 'locale': 'he' },
      body: JSON.stringify({ q: String(q), aggs: 1, store: storeId(), size: size || 30 }) })
      .then(function (r) {
        if (r.status === 401 || r.status === 403 || r.status === 429) throw new Error('refused ' + r.status);
        if (!/json/.test(r.headers.get('content-type') || '')) throw new Error('refused non-json');
        return r.json();
      })
      .then(function (j) { return (j.data || []).map(toCandidate); });
  }

  // Search by the name's words, pick the result with the same barcode; a shorter query next.
  // A name-only match is reported, never added (MAT-1).
  function findProduct(it) {
    var words = rt.query(it.name, 4);
    if (!words.length) return Promise.resolve({ c: null, seen: 0, how: 'none' });
    var seen = 0, all = [];
    // The same barcode; else the site's short code for a padded price-file code (produce: "100").
    function byCode(list) {
      seen += list.length; all = all.concat(list);
      var code = String(it.code), short = rt.short(code);
      return list.find(function (p) { return p.barcode === code; }) || (short !== code ? list.find(function (p) { return p.barcode === short; }) : undefined);
    }
    return search(words.join(' '), 100).then(function (list) {
      var hit = byCode(list);
      if (hit || words.length < 3) return hit;
      return rt.pause().then(function () { return search(words.slice(0, 2).join(' '), 100); }).then(byCode);
    }).then(function (hit) {
      if (hit) return { c: hit, seen: seen, how: 'code' };
      var near = rt.rank(words, all.filter(function (p) { return p.inStock; }), function (p) { return p.name; })[0];
      return { c: near || null, seen: seen, how: near ? 'name' : 'none' };
    });
  }

  function put(cand, amount) {
    var st = store();
    if (!st) throw new Error('not-ready');
    var obj = Object.assign({}, cand.raw || {}, { amount: amount });
    st.commit('cart/updateItem', obj);
    // The site starts its own pricing sync just after the change; wait for it to finish.
    return rt.sleep(300).then(idle);
  }

  window.__saliAdapter = {
    version: 'rami-levy-4',
    loginState: function () {
      var st = store();
      var u = st && st.state.authuser && st.state.authuser.user;
      return { loggedIn: !!u, ready: !!st, store: storeId() };
    },
    fill: function (a, emit) {
      if (!store()) throw new Error('not-ready');
      var items = a.items || [];
      var summary = { added: 0, already: 0, missing: [], errors: 0, method: 'site-store' };
      var i = 0;
      function next() {
        if (i >= items.length) return idle().then(function () { return summary; });
        var it = items[i++];
        return rt.pause().then(function () { return findProduct(it); }).then(function (f) {
          var c = f.how === 'code' ? f.c : null;
          if (!c) { summary.missing.push(it.id); emit({ type: 'item', itemId: it.id, status: 'missing', detail: f.c ? 'נמצא רק לפי שם: ' + f.c.name : 'נבדקו ' + f.seen + ' תוצאות' }); return; }
          if (!c.inStock) { summary.missing.push(it.id); emit({ type: 'item', itemId: it.id, status: 'out', productCode: c.productCode }); return; }
          var have = (lines()[c.productCode] || { amount: 0 }).amount;
          if (have >= it.qty) { summary.already++; emit({ type: 'item', itemId: it.id, status: 'already', productCode: c.productCode, price: c.price, had: have }); return; }
          return put(c, it.qty).then(function () {
            var now = (lines()[c.productCode] || { amount: 0 }).amount;
            if (now < it.qty) throw new Error('not-in-cart');
            summary.added++;
            emit({ type: 'item', itemId: it.id, status: 'added', productCode: c.productCode, qty: it.qty, price: c.price, had: have, detail: c.productCode + (have ? ' · היה ' + have : '') });
          });
        }).catch(function (e) {
          var m = String(e && e.message || e);
          summary.errors++;
          emit({ type: 'item', itemId: it.id, status: 'error', error: m.slice(0, 80) });
          if (/refused|blocked|not-ready/.test(m)) throw e;
        }).then(next);
      }
      return next();
    },
    // Substitutes of the same kind: the first search word must be in the name.
    candidates: function (a) {
      var words = rt.query(a.query || a.name, 3);
      if (!words.length) return [];
      return search(words.join(' '), 100).then(function (list) {
        return rt.rank(words, list.filter(function (c) { return c.inStock; }), function (c) { return c.name; })
          .slice(0, 6).map(function (c) { return { productCode: c.productCode, name: c.name, price: c.price, raw: c.raw }; });
      });
    },
    addOne: function (a) {
      if (!store()) throw new Error('not-ready');
      var have = (lines()[String(a.productCode)] || { amount: 0 }).amount;
      var p = a.raw ? Promise.resolve({ raw: a.raw }) : search(a.name || '', 30).then(function (l) { return l.find(function (c) { return c.productCode === String(a.productCode); }); });
      return p.then(function (c) {
        if (!c) throw new Error('product-not-found');
        return put(c, have + Number(a.qty || 1));
      }).then(function () { return { ok: true }; });
    },
    // The user changes a line's quantity after the fill (0 removes it).
    changeQty: function (a) {
      var st = store();
      if (!st) throw new Error('not-ready');
      var l = lines()[String(a.productCode)];
      if (!l) throw new Error('not-in-cart');
      var q = Number(a.qty);
      if (!(q > 0)) { try { st.commit('cart/removeItem', l.item); } catch (e) {} }
      else st.commit('cart/updateItem', Object.assign({}, l.item, { amount: q }));
      return rt.sleep(300).then(idle).then(function () { var now = lines()[String(a.productCode)]; return { ok: true, qty: now ? now.amount : 0 }; });
    },
    // Undo a substitute: remove that product's line (the user's own lines are never touched).
    removeOne: function (a) {
      var st = store();
      if (!st) throw new Error('not-ready');
      var l = lines()[String(a.productCode)];
      if (!l) return { ok: true, absent: true };
      try { st.commit('cart/removeItem', l.item); } catch (e) {}
      return rt.sleep(300).then(idle).then(function () { return { ok: !lines()[String(a.productCode)] }; });
    },
    // Every product line in the site's cart, to save it as Sali's basket.
    cartLines: function () {
      if (!store()) throw new Error('not-ready');
      var l = lines();
      return Object.keys(l).map(function (k) {
        var it = l[k].item;
        return { productCode: k, barcode: it.barcode != null ? String(it.barcode) : '', name: it.name || '', qty: l[k].amount };
      }).filter(function (x) { return x.qty > 0; });
    },
    // Products only (the delivery line is left out); read from the site's own cart state.
    readCart: function () {
      var st = store();
      if (!st) return { total: null, subtotal: null, count: null };
      return rt.sleep(300).then(idle).then(function () {
        var l = lines();
        var sub = typeof st.state.cart.price === 'number' ? st.state.cart.price : rt.num(st.state.cart.price);
        return { total: sub, subtotal: sub, count: Object.keys(l).length };
      });
    }
  };
  rt.post({ type: 'adapter', chain: 'rami-levy', version: window.__saliAdapter.version });
})();
true;`;
