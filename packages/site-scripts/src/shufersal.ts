// Shufersal online adapter. Uses the site's own endpoints from the page, with the
// user's own session (they log in themselves in the WebView). Never checkout.
// Request formats were checked live on shufersal.co.il (Dec 2026):
//  - product codes are "P_" + the short SKU: barcodes 729000xxxxxxx drop "729" and leading
//    zeros (7290000056845 -> P_56845, 7290004127077 -> P_4127077, checked live 2026-12-20);
//    other barcodes (7290110321277) stay whole;
//  - search by full barcode returns nothing, search by the short SKU finds the product;
//  - add: POST /cart/add, JSON object, header CSRFToken;
//  - change/remove: POST /cart/update?entryNumber&qty&... with form quantity + CSRFToken.

export const SHUFERSAL = String.raw`
(function () {
  var rt = window.__saliRuntime;
  var B = '/online/he';
  rt.allow = [
    /^\/online\/he\/authentication\/get-status-includes-otp$/,
    /^\/online\/he\/search\/results$/,
    /^\/online\/he\/cart\/load$/,
    /^\/online\/he\/cart\/add$/,
    /^\/online\/he\/cart\/update$/
  ];
  var J = { 'Accept': 'application/json', 'X-Requested-With': 'XMLHttpRequest' };
  function csrf() { var m = document.querySelector('meta[name="_csrf"]'); return m ? m.getAttribute('content') : ''; }
  function html(text) { return new DOMParser().parseFromString(text, 'text/html'); }
  function skuOf(code) {
    var c = String(code || '');
    if (/^729000\d{7}$/.test(c)) return String(Number(c.slice(3)));
    return c;
  }

  function priceOf(r) {
    // categoryPrice is what the cart charges a non-member; price.value can be a member/online deal.
    var cp = r.categoryPrice && typeof r.categoryPrice.value === 'number' ? r.categoryPrice.value : null;
    var p = r.price && typeof r.price.value === 'number' ? r.price.value : rt.num(r.price && r.price.formattedValue);
    return cp != null ? cp : p;
  }
  function toCandidate(r) {
    return {
      productCode: r.code, sku: r.sku || null, ean: r.ean || null, name: r.name || '',
      price: priceOf(r),
      sellingMethod: (r.sellingMethod && r.sellingMethod.code) || 'BY_UNIT',
      inStock: !(r.stock && r.stock.stockLevelStatus && r.stock.stockLevelStatus.code === 'outOfStock')
    };
  }

  function search(q, limit) {
    var clean = String(q).replace(/:/g, ' ');
    return rt.call(B + '/search/results?q=' + encodeURIComponent(clean) + ':relevance&limit=' + (limit || 10), { headers: J })
      .then(function (r) { if (r.status === 403 || r.status === 429) throw new Error('refused ' + r.status); if (!r.ok) throw new Error('search ' + r.status); return r.json(); })
      .then(function (j) { return (j.results || []).map(toCandidate); });
  }

  // 1) short SKU (how the site keys products), 2) the full code, 3) the product name.
  function findByCode(code, name) {
    var sku = skuOf(code);
    function exact(list) {
      return list.find(function (c) { return c.productCode === 'P_' + sku || c.productCode === 'P_' + code; })
        || list.find(function (c) { return c.sku === sku || c.sku === code || c.ean === code; });
    }
    return search(sku, 10).then(function (list) {
      var hit = exact(list);
      if (hit) return { c: hit, how: 'code' };
      var again = sku !== code ? rt.pause().then(function () { return search(code, 10); }) : Promise.resolve([]);
      return again.then(function (list2) {
        var hit2 = exact(list2);
        if (hit2) return { c: hit2, how: 'code' };
        var q = rt.words(name, 4).join(' ');
        if (!q) return { c: null, how: 'none' };
        return rt.pause().then(function () { return search(q, 12); }).then(function (list3) {
          // The name search often lists the very product (its code was not searchable).
          var hit3 = exact(list3);
          if (hit3) return { c: hit3, how: 'code' };
          var byName = list3.find(function (c) { return c.inStock && rt.similar(name, c.name); });
          return { c: byName || null, how: byName ? 'name' : 'none' };
        });
      });
    });
  }

  // code -> { qty, entry } from the site's own cart page fragment.
  function cartState() {
    return rt.call(B + '/cart/load?restoreCart=true', { headers: { 'X-Requested-With': 'XMLHttpRequest' } })
      .then(function (r) { if (!r.ok) throw new Error('cart ' + r.status); return r.text(); })
      .then(function (t) {
        var d = html(t), lines = {};
        d.querySelectorAll('[data-product-code][data-entry-qty]').forEach(function (a) {
          var code = a.getAttribute('data-product-code');
          var q = Number(a.getAttribute('data-entry-qty') || 0);
          var n = a.getAttribute('data-entry-number');
          var box = a.closest ? a.closest('li, .miglog-cart-prod, [class*="item"]') : null;
          var nameEl = box ? box.querySelector('[class*="prod-name"], [class*="description"], .text strong, strong') : null;
          if (code && !lines[code]) lines[code] = { qty: q, entry: n, name: nameEl ? nameEl.textContent.replace(/\s+/g, ' ').trim() : '' };
        });
        var sub = 0, nLines = 0;
        d.querySelectorAll('.miglog-prod-totalPrize').forEach(function (e) { var v = rt.num(e.textContent); if (v != null) { sub += v; nLines++; } });
        var tot = d.querySelector('.totalPrice.miglog-cart-summary-visible-only') || d.querySelector('.content-total .totalPrice');
        return {
          lines: lines,
          subtotal: nLines ? Math.round(sub * 100) / 100 : (Object.keys(lines).length ? null : 0),
          total: tot ? rt.num(tot.textContent) : null,
          count: Object.keys(lines).length
        };
      });
  }

  function add(productCode, qty, sellingMethod) {
    var body = JSON.stringify({ productCodePost: productCode, productCode: productCode, sellingMethod: sellingMethod || 'BY_UNIT', qty: String(qty), frontQuantity: String(qty), comment: '', affiliateCode: '' });
    return rt.call(B + '/cart/add?cartContext%5BopenFrom%5D=SEARCH&cartContext%5BrecommendationType%5D=REGULAR', {
      method: 'POST',
      headers: { 'CSRFToken': csrf(), 'Content-Type': 'application/json', 'Accept': 'application/json, text/javascript, */*; q=0.01', 'X-Requested-With': 'XMLHttpRequest' },
      body: body
    }).then(function (r) {
      if (r.status === 403 || r.status === 429) throw new Error('refused ' + r.status);
      if (!r.ok) throw new Error('add ' + r.status);
      return 'add';
    });
  }

  function setQty(entry, qty, sellingMethod) {
    var qs = 'entryNumber=' + encodeURIComponent(entry) + '&qty=' + encodeURIComponent(String(qty)) + '&sellingMethod=' + encodeURIComponent(sellingMethod || 'BY_UNIT')
      + '&comment=&cartContext%5BopenFrom%5D=CART&cartContext%5BrecommendationType%5D=REGULAR';
    var form = 'quantity=' + encodeURIComponent(String(qty)) + '&CSRFToken=' + encodeURIComponent(csrf());
    return rt.call(B + '/cart/update?' + qs, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8', 'Accept': '*/*', 'X-Requested-With': 'XMLHttpRequest' },
      body: form
    }).then(function (r) {
      if (r.status === 403 || r.status === 429) throw new Error('refused ' + r.status);
      if (!r.ok) throw new Error('update ' + r.status);
      return 'update';
    });
  }

  window.__saliAdapter = {
    version: 'shufersal-4',
    loginState: function () {
      return rt.call(B + '/authentication/get-status-includes-otp', { headers: J })
        .then(function (r) { return r.text(); })
        .then(function (t) { return { loggedIn: String(t).trim() === 'true' }; });
    },
    // items: [{id, code, qty, name}] -> progress messages, then a summary.
    // Raises a line that has less than the basket asks for; never lowers or removes the user's own lines.
    fill: function (a, emit) {
      var items = a.items || [];
      var summary = { added: 0, already: 0, missing: [], errors: 0, method: null };
      return cartState().then(function (st) {
        var existing = st.lines;
        var i = 0;
        var wrote = {};
        function next() {
          if (i >= items.length) return verify();
          var it = items[i++];
          return findByCode(it.code, it.name).then(function (f) {
            var c = f.how === 'code' ? f.c : null;
            // A name match is never added on its own (MAT-1): the user approves it as a substitute.
            if (!c) { summary.missing.push(it.id); emit({ type: 'item', itemId: it.id, status: 'missing', detail: f.c ? 'נמצא רק לפי שם: ' + f.c.name : 'מק"ט ' + skuOf(it.code) }); return; }
            if (!c.inStock) { summary.missing.push(it.id); emit({ type: 'item', itemId: it.id, status: 'out', productCode: c.productCode }); return; }
            var line = existing[c.productCode];
            var have = line ? line.qty : 0;
            if (have >= it.qty) { summary.already++; emit({ type: 'item', itemId: it.id, status: 'already', productCode: c.productCode, price: c.price, had: have }); return; }
            var op = line && line.entry != null
              ? function () { return setQty(line.entry, it.qty, c.sellingMethod); }
              : function () { return add(c.productCode, it.qty, c.sellingMethod); };
            return rt.pause().then(op).then(function (how) {
              wrote[c.productCode] = { itemId: it.id, qty: it.qty };
              existing[c.productCode] = { qty: it.qty, entry: line ? line.entry : null };
              summary.added++; summary.method = how;
              emit({ type: 'item', itemId: it.id, status: 'added', productCode: c.productCode, qty: it.qty, price: c.price, had: have, detail: c.productCode + (have ? ' · היה ' + have : '') });
            });
          }).catch(function (e) {
            var m = String(e && e.message || e);
            summary.errors++;
            emit({ type: 'item', itemId: it.id, status: 'error', error: m.slice(0, 80) });
            if (/refused|blocked/.test(m)) throw e; // stop on refusal: never retry around protection
          }).then(next);
        }
        // The site answers 200 even when it kept nothing (a visitor who has not chosen delivery,
        // a session that ended): read the cart again and report what is really there.
        function verify() {
          var codes = Object.keys(wrote);
          if (!codes.length) return summary;
          return rt.pause().then(cartState).then(function (now) {
            codes.forEach(function (code) {
              var l = now.lines[code];
              if (!l || l.qty < wrote[code].qty) {
                summary.added--; summary.errors++;
                emit({ type: 'item', itemId: wrote[code].itemId, status: 'error', error: 'not-in-cart' });
              }
            });
            if (summary.added <= 0 && summary.errors >= codes.length) summary.notKept = true;
            return summary;
          });
        }
        return next();
      });
    },
    // Substitutes of the same kind: the first search word must be in the name.
    candidates: function (a) {
      var words = rt.query(a.query || a.name, 3);
      if (!words.length) return [];
      return search(words.join(' '), 30).then(function (list) {
        return rt.rank(words, list.filter(function (c) { return c.inStock; }), function (c) { return c.name; }).slice(0, 6);
      });
    },
    addOne: function (a) { return add(a.productCode, a.qty, a.sellingMethod).then(function () { return { ok: true }; }); },
    // Every product line in the site's cart, to save it as Sali's basket. P_56845 -> 7290000056845.
    cartLines: function () {
      return cartState().then(function (st) {
        return Object.keys(st.lines).map(function (code) {
          var sku = code.replace(/^P_/, '');
          var barcode = /^\d{1,7}$/.test(sku) ? '729' + ('0000000000' + sku).slice(-10) : sku;
          return { productCode: code, barcode: barcode, name: st.lines[code].name || '', qty: st.lines[code].qty };
        }).filter(function (x) { return x.qty > 0; });
      });
    },
    // The user changes a line's quantity after the fill (0 removes it).
    changeQty: function (a) {
      return cartState().then(function (st) {
        var l = st.lines[a.productCode];
        if (!l || l.entry == null) throw new Error('not-in-cart');
        var q = Math.max(0, Number(a.qty) || 0);
        return setQty(l.entry, q, a.sellingMethod).then(function () { return { ok: true, qty: q }; });
      });
    },
    // Undo a substitute: remove that product's line.
    removeOne: function (a) {
      return cartState().then(function (st) {
        var l = st.lines[a.productCode];
        if (!l || l.entry == null) return { ok: true, absent: true };
        return setQty(l.entry, 0, a.sellingMethod).then(function () { return { ok: true }; });
      });
    },
    // total: what the site shows to pay (includes delivery/service fee); subtotal: products only.
    readCart: function () {
      return cartState().then(function (st) { return { total: st.total, subtotal: st.subtotal, count: st.count }; });
    }
  };
  rt.post({ type: 'adapter', chain: 'shufersal', version: window.__saliAdapter.version });
})();
true;`;
