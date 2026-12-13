// Rami Levy online adapter. The site is a single-page app that talks to
// https://www.rami-levy.co.il/api/catalog (search) and /api/v2/cart (whole-cart sync),
// with an "authorization: Bearer" and an "ecomtoken" header from the user's own login.
// Endpoint shapes follow the open-source clients fr0stnk/rami-levy-mcp and
// shilomagen/rami-levy-mcp. Sali never sees or sends the tokens anywhere: the hook keeps
// them in page memory only, to repeat the site's own requests from the same page.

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
  rt.allow = [/^\/api\/catalog$/, /^\/api\/v2\/cart$/];
  var DELIVERY_LINE = /משלוח/;

  function scanStorage() {
    // Fallback when the site has not made a request yet: look for the tokens in its storage.
    try {
      for (var i = 0; i < localStorage.length; i++) {
        var k = localStorage.key(i), v = localStorage.getItem(k) || '';
        if (!mem.ecom && /ecom/i.test(k) && /^eyJ/.test(v)) mem.ecom = v;
        if (!mem.auth && /token|auth/i.test(k) && /^eyJ/.test(v) && v !== mem.ecom) mem.auth = 'Bearer ' + v;
        if (!mem.store && /store/i.test(k) && /^\d{2,4}$/.test(v)) mem.store = v;
      }
    } catch (e) {}
  }
  function headers() {
    var h = { 'accept': 'application/json, text/plain, */*', 'content-type': 'application/json;charset=UTF-8', 'locale': 'he' };
    if (mem.auth) h.authorization = /^Bearer /.test(mem.auth) ? mem.auth : 'Bearer ' + mem.auth;
    if (mem.ecom) h.ecomtoken = mem.ecom;
    return h;
  }
  function ready() { scanStorage(); return !!(mem.auth && mem.ecom && mem.store); }

  function search(q, size) {
    return rt.call('/api/catalog', { method: 'POST', headers: headers(), body: JSON.stringify({ q: String(q), aggs: 1, store: mem.store, size: size || 30 }) })
      .then(function (r) {
        if (r.status === 401 || r.status === 403 || r.status === 429) throw new Error('refused ' + r.status);
        if (!/json/.test(r.headers.get('content-type') || '')) throw new Error('refused non-json');
        return r.json();
      })
      .then(function (j) {
        return (Array.isArray(j.data) ? j.data : []).map(function (p) {
          return {
            productId: String(p.id), barcode: p.barcode != null ? String(p.barcode) : null, name: p.name || (p.he && p.he.name) || '',
            price: p.price && typeof p.price === 'object' ? p.price.price : p.price,
            byKilo: !!(p.prop && p.prop.by_kilo), inStock: !(p.prop && p.prop.status === 0)
          };
        });
      });
  }

  function sync(items) {
    var supply = mem.supplyAt;
    if (!supply) { var d = new Date(); d.setDate(d.getDate() + 1); d.setHours(0, 0, 0, 0); supply = d.toISOString(); }
    return rt.call('/api/v2/cart', { method: 'POST', headers: headers(), body: JSON.stringify({ store: mem.store, isClub: 0, supplyAt: supply, items: items, meta: null }) })
      .then(function (r) {
        if (r.status === 401 || r.status === 403 || r.status === 429) throw new Error('refused ' + r.status);
        if (!/json/.test(r.headers.get('content-type') || '')) throw new Error('refused non-json');
        return r.json();
      })
      .then(function (j) {
        var lines = (Array.isArray(j.items) ? j.items : []).filter(function (i) { return !DELIVERY_LINE.test(i.name || ''); });
        mem.cart = lines.map(function (i) { return { id: String(i.id), q: Number(i.quantity), n: i.name || '' }; });
        mem.lastTotal = typeof j.price === 'number' ? j.price : rt.num(j.price);
        return { total: mem.lastTotal, lines: mem.cart };
      });
  }

  // The catalog does not search by barcode (checked live, Dec 2026: a barcode query returns 0).
  // Search by the product's name words, then pick the result whose barcode matches;
  // a shorter query next; a name match only as the last resort.
  function findProduct(it) {
    var words = rt.words(it.name, 4);
    if (!words.length) return Promise.resolve({ c: null, seen: 0 });
    var seen = 0;
    function byCode(list) { seen += list.length; return list.find(function (p) { return p.barcode === String(it.code); }); }
    return search(words.join(' '), 100).then(function (list) {
      var hit = byCode(list);
      if (hit || words.length < 3) return { c: hit || null, list: list };
      return rt.pause().then(function () { return search(words.slice(0, 2).join(' '), 100); }).then(function (list2) {
        return { c: byCode(list2) || null, list: list.concat(list2) };
      });
    }).then(function (r) {
      if (r.c) return { c: r.c, seen: seen, how: 'code' };
      var byName = r.list.find(function (p) { return p.inStock && rt.similar(it.name, p.name); });
      return { c: byName || null, seen: seen, how: byName ? 'name' : 'none' };
    });
  }

  window.__saliAdapter = {
    version: 'rami-levy-2',
    loginState: function () {
      var ok = ready();
      return { loggedIn: ok ? true : null, sawSiteRequests: mem.seen || 0, hasStore: !!mem.store };
    },
    // Rami Levy replaces the whole cart on every sync, so the current cart must be known
    // (from the site's own last sync) or the user must agree to replace it.
    fill: function (a, emit) {
      if (!ready()) throw new Error('not-ready: open the site, log in, and browse one page');
      if (!mem.cart && !a.allowReplace) return { needsConfirm: 'replace-cart' };
      var items = a.items || [];
      var map = {}; var summary = { added: 0, already: 0, missing: [], errors: 0 };
      (mem.cart || []).forEach(function (l) { if (!DELIVERY_LINE.test(l.n)) map[l.id] = l.q; });
      var resolved = [];
      var i = 0;
      function next() {
        if (i >= items.length) return finish();
        var it = items[i++];
        return rt.pause().then(function () { return findProduct(it); }).then(function (f) {
          var c = f.how === 'code' ? f.c : null;
          // A name match is never added on its own (MAT-1): the user approves it as a substitute.
          if (!c) { summary.missing.push(it.id); emit({ type: 'item', itemId: it.id, status: 'missing', detail: f.c ? 'נמצא רק לפי שם: ' + f.c.name : 'נבדקו ' + f.seen + ' תוצאות' }); return; }
          if (!c.inStock) { summary.missing.push(it.id); emit({ type: 'item', itemId: it.id, status: 'out', productCode: c.productId }); return; }
          var have = map[c.productId] || 0;
          if (have >= it.qty) { summary.already++; emit({ type: 'item', itemId: it.id, status: 'already', productCode: c.productId, price: c.price }); return; }
          map[c.productId] = it.qty;
          resolved.push({ it: it, c: c });
        }).catch(function (e) {
          var m = String(e && e.message || e);
          summary.errors++; emit({ type: 'item', itemId: it.id, status: 'error', error: m.slice(0, 80) });
          if (/refused|blocked/.test(m)) throw e;
        }).then(next);
      }
      function finish() {
        if (!resolved.length) return summary;
        var payload = {};
        Object.keys(map).forEach(function (id) { payload[id] = Number(map[id]).toFixed(2); });
        return rt.pause().then(function () { return sync(payload); }).then(function (res) {
          var inCart = {}; res.lines.forEach(function (l) { inCart[l.id] = l.q; });
          resolved.forEach(function (r) {
            if (inCart[r.c.productId]) { summary.added++; emit({ type: 'item', itemId: r.it.id, status: 'added', productCode: r.c.productId, qty: r.it.qty, price: r.c.price }); }
            else { summary.missing.push(r.it.id); emit({ type: 'item', itemId: r.it.id, status: 'out', productCode: r.c.productId }); }
          });
          summary.serverTotal = res.total;
          return summary;
        });
      }
      return next();
    },
    candidates: function (a) {
      var q = rt.words(a.name, 3).join(' ');
      if (!q || !ready()) return [];
      return search(q).then(function (list) {
        return list.filter(function (p) { return p.inStock; }).slice(0, 4).map(function (p) {
          return { productCode: p.productId, name: p.name, price: p.price, sellingMethod: p.byKilo ? 'BY_WEIGHT' : 'BY_UNIT', inStock: true };
        });
      });
    },
    addOne: function (a) {
      if (!ready()) throw new Error('not-ready');
      // Without the current cart a sync would replace it with this one item.
      if (!mem.cart) throw new Error('cart-unknown');
      var payload = {};
      (mem.cart || []).forEach(function (l) { payload[l.id] = Number(l.q).toFixed(2); });
      payload[a.productCode] = Number(a.qty).toFixed(2);
      return sync(payload).then(function (res) { return { ok: res.lines.some(function (l) { return l.id === String(a.productCode); }) }; });
    },
    // No request: a fresh sync would write Sali's copy of the cart over changes made elsewhere.
    // The total is the one the site returned on Sali's own last sync.
    readCart: function () {
      if (!mem.cart) return { total: null, count: null };
      return { total: mem.lastTotal == null ? null : mem.lastTotal, count: mem.cart.length };
    }
  };
  rt.post({ type: 'adapter', chain: 'rami-levy', version: window.__saliAdapter.version });
})();
true;`;
