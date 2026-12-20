// Victory online adapter (the new Next.js site). Checked live in Chrome on 2026-12-20:
// - search: GET https://api.victoryonline.co.il/api/web/search?q=...&page=0&hitsPerPage=N
//   -> data.hits [{id, sku (the barcode; produce has a short code such as "2036"), name, price,
//   inStock, isWeight}]; a barcode as the query finds that product;
// - cart: GET /api/web/cart and PUT /api/web/cart with body [{id, quantity}] (the quantity is
//   set, not added; 0 removes), both with header Cart-Session-Id (the site keeps it in
//   localStorage "cart-session-id"); the PUT answers with the whole cart;
// - weighed products count in 500 g steps on the site (quantity 1 = 0.5 kg); Sali counts kg;
// - a visitor can fill once the delivery address is set on the site ("לאן שולחים?"), which
//   creates the cart session. Sali only checks that the address exists and never reads it;
// - after a change, a focus event makes the site's own header read the cart again.

export const VICTORY = String.raw`
(function () {
  var rt = window.__saliRuntime;
  var API = 'https://api.victoryonline.co.il/api/web';
  rt.allow = [/^https:\/\/api\.victoryonline\.co\.il\/api\/web\/search$/, /^https:\/\/api\.victoryonline\.co\.il\/api\/web\/cart$/];

  function sid() { try { return localStorage.getItem('cart-session-id') || ''; } catch (e) { return ''; } }
  function hasAddress() { try { return !!localStorage.getItem('shipping'); } catch (e) { return false; } }
  function headers(json) {
    var h = { 'accept': 'application/json', 'Cart-Session-Id': sid() };
    if (json) h['Content-Type'] = 'application/json';
    return h;
  }
  function answer(r) {
    if (r.status === 403 || r.status === 429) throw new Error('refused ' + r.status);
    if (!r.ok) throw new Error('site ' + r.status);
    return r.json();
  }
  function toCandidate(h) {
    return { productCode: String(h.id), barcode: h.sku != null ? String(h.sku) : '', name: h.name || '', price: rt.num(h.price), inStock: h.inStock !== false, weighable: h.isWeight === true };
  }
  function search(q, size) {
    return rt.call(API + '/search?q=' + encodeURIComponent(String(q)) + '&page=0&hitsPerPage=' + (size || 20) + '&source=header', { headers: { 'accept': 'application/json' } })
      .then(answer).then(function (j) { return ((j && j.data && j.data.hits) || []).map(toCandidate); });
  }
  function readCartRaw() {
    if (!sid()) return Promise.reject(new Error('not-ready'));
    return rt.call(API + '/cart', { headers: headers(false) }).then(answer).then(function (j) { return (j && j.data) || {}; });
  }
  // Site quantities: weighed products in 500 g steps.
  function toSite(qty, weighable) { return weighable ? Math.max(1, Math.round(Number(qty) * 2)) : Number(qty); }
  function fromSite(q, weighable) { return weighable ? Number(q) / 2 : Number(q); }
  function linesOf(data) {
    var out = {};
    (data.items || []).forEach(function (i) { if (i && i.id != null) out[String(i.id)] = { amount: fromSite(i.quantity, i.isWeight === true), siteQty: Number(i.quantity) || 0, item: i }; });
    return out;
  }
  function put(id, siteQty) {
    if (!sid()) return Promise.reject(new Error('not-ready'));
    return rt.call(API + '/cart', { method: 'PUT', headers: headers(true), body: JSON.stringify([{ id: String(id), quantity: siteQty }]) })
      .then(answer).then(function (j) { return (j && j.data) || {}; });
  }
  function refreshSite() {
    try { document.dispatchEvent(new Event('visibilitychange')); window.dispatchEvent(new Event('focus')); } catch (e) {}
  }

  // The same barcode; else the site's short code for a padded price-file code (produce).
  function findProduct(it) {
    var code = String(it.code || ''), short = rt.short(code);
    function exact(list) { return list.find(function (c) { return c.barcode === code; }) || (short !== code ? list.find(function (c) { return c.barcode === short; }) : undefined); }
    var all = [];
    return search(code, 10).then(function (l) {
      all = all.concat(l);
      var hit = exact(l);
      if (hit || short === code) return hit;
      return rt.pause().then(function () { return search(short, 10); }).then(function (l2) { all = all.concat(l2); return exact(l2); });
    }).then(function (hit) {
      if (hit) return { c: hit, how: 'code' };
      var words = rt.query(it.name, 3);
      if (!words.length) return { c: null, how: 'none' };
      return rt.pause().then(function () { return search(words.join(' '), 20); }).then(function (l3) {
        var h3 = exact(l3);
        if (h3) return { c: h3, how: 'code' };
        var near = rt.rank(words, l3.filter(function (c) { return c.inStock; }), function (c) { return c.name; })[0];
        return { c: near || null, how: near ? 'name' : 'none' };
      });
    });
  }

  window.__saliAdapter = {
    version: 'victory-1',
    // A visitor can fill once the delivery address is set on the site (it starts the cart).
    loginState: function () {
      var ready = !!sid() && hasAddress();
      return { loggedIn: false, ready: true, canFill: ready, needs: ready ? null : 'address' };
    },
    fill: function (a, emit) {
      var items = a.items || [];
      var summary = { added: 0, already: 0, missing: [], errors: 0, method: 'site-api' };
      var i = 0;
      return readCartRaw().then(function (data) {
        var cart = linesOf(data);
        function next() {
          if (i >= items.length) { refreshSite(); return summary; }
          var it = items[i++];
          return rt.pause().then(function () { return findProduct(it); }).then(function (f) {
            var c = f.how === 'code' ? f.c : null;
            if (!c) { summary.missing.push(it.id); emit({ type: 'item', itemId: it.id, status: 'missing', detail: f.c ? 'נמצא רק לפי שם: ' + f.c.name : 'לא נמצא לפי ברקוד' }); return; }
            if (!c.inStock) { summary.missing.push(it.id); emit({ type: 'item', itemId: it.id, status: 'out', productCode: c.productCode }); return; }
            var have = (cart[c.productCode] || { amount: 0 }).amount;
            if (have >= it.qty) { summary.already++; emit({ type: 'item', itemId: it.id, status: 'already', productCode: c.productCode, price: c.price, had: have }); return; }
            return rt.pause().then(function () { return put(c.productCode, toSite(it.qty, c.weighable)); }).then(function (after) {
              cart = linesOf(after);
              var now = (cart[c.productCode] || { amount: 0 }).amount;
              if (now < it.qty - 0.01) throw new Error('not-in-cart');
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
      });
    },
    candidates: function (a) {
      var words = rt.query(a.query || a.name, 3);
      if (!words.length) return [];
      return search(words.join(' '), 30).then(function (l) {
        return rt.rank(words, l.filter(function (c) { return c.inStock; }), function (c) { return c.name; })
          .slice(0, 6).map(function (c) { return { productCode: c.productCode, name: c.name, price: c.price, weighable: c.weighable }; });
      });
    },
    addOne: function (a) {
      return readCartRaw().then(function (data) {
        var l = linesOf(data)[String(a.productCode)];
        var weighable = l ? l.item.isWeight === true : a.weighable === true;
        var have = l ? l.amount : 0;
        return put(a.productCode, toSite(have + Number(a.qty || 1), weighable));
      }).then(function () { refreshSite(); return { ok: true }; });
    },
    changeQty: function (a) {
      return readCartRaw().then(function (data) {
        var l = linesOf(data)[String(a.productCode)];
        if (!l) throw new Error('not-in-cart');
        var q = Math.max(0, Number(a.qty) || 0);
        return put(a.productCode, q > 0 ? toSite(q, l.item.isWeight === true) : 0).then(function (after) {
          refreshSite();
          var now = linesOf(after)[String(a.productCode)];
          return { ok: true, qty: now ? now.amount : 0 };
        });
      });
    },
    removeOne: function (a) {
      return readCartRaw().then(function (data) {
        if (!linesOf(data)[String(a.productCode)]) return { ok: true, absent: true };
        return put(a.productCode, 0).then(function (after) { refreshSite(); return { ok: !linesOf(after)[String(a.productCode)] }; });
      });
    },
    cartLines: function () {
      return readCartRaw().then(function (data) {
        var l = linesOf(data);
        return Object.keys(l).map(function (k) { return { productCode: k, barcode: '', name: l[k].item.name || '', qty: l[k].amount }; })
          .filter(function (x) { return x.qty > 0; });
      });
    },
    // subtotal: products; total: what the site shows to pay (with the delivery fee).
    readCart: function () {
      if (!sid()) return { total: null, subtotal: null, count: null };
      return readCartRaw().then(function (d) {
        return { total: rt.num(d.total), subtotal: rt.num(d.productsTotal != null ? d.productsTotal : d.subtotal), count: (d.items || []).length };
      });
    }
  };
  rt.post({ type: 'adapter', chain: 'victory', version: window.__saliAdapter.version });
})();
true;`;
