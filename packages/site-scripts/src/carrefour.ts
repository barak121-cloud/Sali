// Carrefour online adapter. Checked live in Chrome on 2026-12-20:
// - the site is an AngularJS app ("retailer" platform, retailer 1540); requests a script makes
//   with fetch() are stopped by the site's bot protection (403 challenge), so Sali never makes
//   its own requests here: it uses the site's own services, the way its "add" button does
//   (like Rami Levy's store). Nothing is retried around a refusal;
// - products: Api.request GET /v2/retailers/{rid}/branches/{bid}/products, filter term
//   "barcode" (exact), or "query" for a name search;
// - cart: Cart.addLine({product, quantity}) adds to an existing line, Cart.removeLine(line);
//   Cart.getLines(): type 1 = product, type 2 = delivery fee;
// - a visitor can fill a cart once a delivery city is chosen (Config.area); the branch follows
//   the city. Messages carry codes, quantities, prices and statuses only (never the city).

export const CARREFOUR = String.raw`
(function () {
  var rt = window.__saliRuntime;
  rt.allow = []; // no request of Sali's own on this site

  function ng() {
    try {
      var el = document.querySelector('[ng-app]') || document.body;
      var inj = window.angular && window.angular.element(el).injector();
      if (!inj || !inj.has('Cart') || !inj.has('Api') || !inj.has('Config')) return null;
      var cfg = inj.get('Config');
      if (!cfg.retailer || !cfg.branch) return null;
      return { cart: inj.get('Cart'), api: inj.get('Api'), cfg: cfg, user: inj.has('User') ? inj.get('User') : null };
    } catch (e) { return null; }
  }
  function need() { var s = ng(); if (!s) throw new Error('not-ready'); return s; }
  function nameOf(p) { var n = p && p.names && (p.names[1] || p.names[2]); return (n && (n.short || n.long)) || ''; }

  // Only one kind of request, through the site's own client: the product list of this branch.
  function products(params) {
    var s = need();
    var url = '/v2/retailers/' + s.cfg.retailer.id + '/branches/' + s.cfg.branch.id + '/products';
    var p = Object.assign({ appId: 4, from: 0, size: 10, languageId: 1 }, params);
    return s.api.request({ method: 'GET', url: url, params: p }).then(function (r) { return (r && r.products) || []; }, function (e) {
      var st = e && e.status;
      throw new Error(st === 403 || st === 429 ? 'refused ' + st : 'search ' + (st || 'failed'));
    });
  }
  function toCandidate(p) {
    var b = p.branch || {};
    return { productCode: String(p.id), name: nameOf(p), price: rt.num(b.regularPrice), inStock: b.isOutOfStock !== true && b.isActive !== false, weighable: !!p.isWeighable, raw: p };
  }
  function byBarcode(code) { return products({ size: 5, filters: JSON.stringify({ must: { term: { barcode: String(code) } } }) }).then(function (l) { return l.map(toCandidate); }); }
  function byName(q, size) { return products({ size: size || 30, query: String(q), isSearch: true }).then(function (l) { return l.map(toCandidate); }); }

  function findProduct(it) {
    var code = String(it.code || ''), short = rt.short(code);
    return byBarcode(code).then(function (l) {
      if (l.length) return { c: l[0], how: 'code' };
      if (short === code) return [];
      return rt.pause().then(function () { return byBarcode(short); });
    }).then(function (r) {
      if (r && r.how) return r;
      if (r && r.length) return { c: r[0], how: 'code' };
      var words = rt.query(it.name, 3);
      if (!words.length) return { c: null, how: 'none' };
      return rt.pause().then(function () { return byName(words.join(' '), 20); }).then(function (l) {
        var near = rt.rank(words, l.filter(function (c) { return c.inStock; }), function (c) { return c.name; })[0];
        return { c: near || null, how: near ? 'name' : 'none' };
      });
    });
  }

  function lines() {
    var out = {};
    need().cart.getLines().forEach(function (l) {
      if (l && l.type === 1 && l.product && l.product.id != null) out[String(l.product.id)] = { amount: Number(l.quantity) || 0, line: l };
    });
    return out;
  }
  function settle() {
    var s = ng(), n = 0;
    return rt.sleep(400).then(function () {
      return new Promise(function (res) {
        (function tick() { if (!s || !s.cart.total || !s.cart.total.calculating || n++ > 40) return res(); setTimeout(tick, 150); })();
      });
    });
  }
  function setAmount(c, amount) {
    var s = need();
    var l = lines()[c.productCode];
    var have = l ? l.amount : 0;
    if (amount <= 0) { if (l) s.cart.removeLine(l.line); return settle(); }
    if (amount > have) s.cart.addLine({ product: (l && l.line.product) || c.raw, quantity: Math.round((amount - have) * 1000) / 1000 });
    else if (amount < have) { s.cart.removeLine(l.line); s.cart.addLine({ product: l.line.product, quantity: amount }); }
    return settle();
  }

  window.__saliAdapter = {
    version: 'carrefour-1',
    // A visitor can fill once a delivery city is chosen on the site; signing in is for checkout.
    loginState: function () {
      var s = ng();
      var u = s && s.user && s.user.session;
      var area = !!(s && s.cfg.area && s.cfg.branchAreaId);
      return { loggedIn: !!(u && u.userId), ready: !!s, canFill: !!s && area, needs: s && !area ? 'area' : null };
    },
    fill: function (a, emit) {
      need();
      var items = a.items || [];
      var summary = { added: 0, already: 0, missing: [], errors: 0, method: 'site-cart' };
      var i = 0;
      function next() {
        if (i >= items.length) return settle().then(function () { return summary; });
        var it = items[i++];
        return rt.pause().then(function () { return findProduct(it); }).then(function (f) {
          var c = f.how === 'code' ? f.c : null;
          if (!c) { summary.missing.push(it.id); emit({ type: 'item', itemId: it.id, status: 'missing', detail: f.c ? 'נמצא רק לפי שם: ' + f.c.name : 'לא נמצא לפי ברקוד' }); return; }
          if (!c.inStock) { summary.missing.push(it.id); emit({ type: 'item', itemId: it.id, status: 'out', productCode: c.productCode }); return; }
          var have = (lines()[c.productCode] || { amount: 0 }).amount;
          if (have >= it.qty) { summary.already++; emit({ type: 'item', itemId: it.id, status: 'already', productCode: c.productCode, price: c.price, had: have }); return; }
          return setAmount(c, it.qty).then(function () {
            var now = (lines()[c.productCode] || { amount: 0 }).amount;
            if (now < it.qty) throw new Error('not-in-cart');
            summary.added++;
            emit({ type: 'item', itemId: it.id, status: 'added', productCode: c.productCode, qty: it.qty, price: c.price, had: have, detail: c.productCode + (have ? ' · היה ' + have : '') });
          });
        }).catch(function (e) {
          var m = String(e && e.message || e);
          summary.errors++;
          emit({ type: 'item', itemId: it.id, status: 'error', error: m.slice(0, 80) });
          if (/refused|not-ready/.test(m)) throw e;
        }).then(next);
      }
      return next();
    },
    candidates: function (a) {
      var words = rt.query(a.query || a.name, 3);
      if (!words.length) return [];
      return byName(words.join(' '), 30).then(function (l) {
        return rt.rank(words, l.filter(function (c) { return c.inStock; }), function (c) { return c.name; })
          .slice(0, 6).map(function (c) { return { productCode: c.productCode, name: c.name, price: c.price, raw: c.raw }; });
      });
    },
    addOne: function (a) {
      var have = (lines()[String(a.productCode)] || { amount: 0 }).amount;
      var p = a.raw ? Promise.resolve({ productCode: String(a.productCode), raw: a.raw })
        : byName(a.name || '', 30).then(function (l) { return l.find(function (c) { return c.productCode === String(a.productCode); }); });
      return p.then(function (c) {
        if (!c) throw new Error('product-not-found');
        return setAmount(c, have + Number(a.qty || 1));
      }).then(function () { return { ok: true }; });
    },
    changeQty: function (a) {
      var l = lines()[String(a.productCode)];
      if (!l) throw new Error('not-in-cart');
      return setAmount({ productCode: String(a.productCode), raw: l.line.product }, Math.max(0, Number(a.qty) || 0)).then(function () {
        var now = lines()[String(a.productCode)];
        return { ok: true, qty: now ? now.amount : 0 };
      });
    },
    removeOne: function (a) {
      var l = lines()[String(a.productCode)];
      if (!l) return { ok: true, absent: true };
      need().cart.removeLine(l.line);
      return settle().then(function () { return { ok: !lines()[String(a.productCode)] }; });
    },
    cartLines: function () {
      var l = lines();
      return Object.keys(l).map(function (k) { return { productCode: k, barcode: '', name: nameOf(l[k].line.product), qty: l[k].amount }; })
        .filter(function (x) { return x.qty > 0; });
    },
    // subtotal: products only (total.finalPriceWithTax); total: what the site shows to pay, with
    // the delivery line and any service fee (each an object with its own finalPriceWithTax).
    readCart: function () {
      var s = ng();
      if (!s) return { total: null, subtotal: null, count: null };
      return settle().then(function () {
        var t = s.cart.total || {};
        var part = function (o) { return o && typeof o === 'object' ? (rt.num(o.finalPriceWithTax) || 0) : (rt.num(o) || 0); };
        var sub = rt.num(t.finalPriceWithTax);
        var r2 = function (x) { return Math.round(x * 100) / 100; };
        return { total: sub != null ? r2(sub + part(t.deliveryCost) + part(t.serviceFee)) : null, subtotal: sub != null ? r2(sub) : null, count: Object.keys(lines()).length };
      });
    }
  };
  rt.post({ type: 'adapter', chain: 'carrefour', version: window.__saliAdapter.version });
})();
true;`;
