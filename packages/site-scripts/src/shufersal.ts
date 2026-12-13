// Shufersal online adapter. Uses the site's own endpoints from the page, with the
// user's own session (they log in themselves in the WebView). Never checkout.
// Endpoints follow the public notes in digitalbastard103/shufersal-cart (docs/SHUFERSAL-API.md)
// and eshaham/shufersal-automation issue #35 (add moved from /cart/addGrid to /cart/add).

export const SHUFERSAL = String.raw`
(function () {
  var rt = window.__saliRuntime;
  var B = '/online/he';
  rt.allow = [
    /^\/online\/he\/authentication\/get-status-includes-otp$/,
    /^\/online\/he\/search\/results$/,
    /^\/online\/he\/cart\/load$/,
    /^\/online\/he\/cart\/cartsummary$/,
    /^\/online\/he\/cart\/addGrid$/,
    /^\/online\/he\/cart\/add$/,
    /^\/online\/he\/cart\/update$/
  ];
  var J = { 'Accept': 'application/json', 'X-Requested-With': 'XMLHttpRequest' };
  function csrf() { var m = document.querySelector('meta[name="_csrf"]'); return m ? m.getAttribute('content') : ''; }
  function html(text) { return new DOMParser().parseFromString(text, 'text/html'); }

  function toCandidate(r) {
    return {
      productCode: r.code, sku: r.sku || null, ean: r.ean || null, name: r.name || '',
      price: r.price && typeof r.price.value === 'number' ? r.price.value : rt.num(r.price && r.price.formattedValue),
      sellingMethod: (r.sellingMethod && r.sellingMethod.code) || 'BY_UNIT',
      inStock: !(r.stock && r.stock.stockLevelStatus && r.stock.stockLevelStatus.code === 'outOfStock')
    };
  }

  function search(q, limit) {
    var clean = String(q).replace(/:/g, ' ');
    return rt.call(B + '/search/results?q=' + encodeURIComponent(clean) + ':relevance&limit=' + (limit || 10), { headers: J })
      .then(function (r) { if (!r.ok) throw new Error('search ' + r.status); return r.json(); })
      .then(function (j) { return (j.results || []).map(toCandidate); });
  }

  // Exact code first; otherwise a result from the barcode search whose name matches ours.
  function findByCode(code, name) {
    return search(code, 10).then(function (list) {
      var hit = list.find(function (c) { return c.productCode === 'P_' + code; })
        || list.find(function (c) { return c.sku === code || c.ean === code; });
      if (hit) return { c: hit, how: 'code', results: list.length };
      var byName = name ? list.find(function (c) { return rt.similar(name, c.name); }) : null;
      return { c: byName || null, how: byName ? 'name' : 'none', results: list.length };
    });
  }

  function cartLines() {
    return rt.call(B + '/cart/load?restoreCart=true', { headers: { 'X-Requested-With': 'XMLHttpRequest' } })
      .then(function (r) { return r.text(); })
      .then(function (t) {
        var d = html(t), out = {};
        d.querySelectorAll('[data-product-code]').forEach(function (a) {
          var code = a.getAttribute('data-product-code');
          var q = Number(a.getAttribute('data-entry-qty') || 0);
          if (code) out[code] = (out[code] || 0) + q;
        });
        return out;
      });
  }

  function add(productCode, qty, sellingMethod) {
    var token = csrf();
    var body = JSON.stringify([{ productCode: productCode, quantity: qty, frontQuantity: qty, sellingMethod: sellingMethod || 'BY_UNIT', comment: '', longTail: false }]);
    return rt.call(B + '/cart/addGrid?cartContext[openFrom]=LIST&cartContext[recommendationType]=REGULAR', {
      method: 'POST', headers: { 'Content-Type': 'application/json', 'csrftoken': token, 'X-Requested-With': 'XMLHttpRequest' }, body: body
    }).then(function (r) {
      if (r.ok) return 'grid';
      if (r.status === 403 || r.status === 429) throw new Error('refused ' + r.status);
      var form = new URLSearchParams();
      form.set('productCodePost', productCode); form.set('productCode', productCode);
      form.set('qty', String(qty)); form.set('quantity', String(qty)); form.set('frontQuantity', String(qty));
      form.set('sellingMethod', sellingMethod || 'BY_UNIT'); form.set('CSRFToken', token);
      return rt.call(B + '/cart/add?cartContext[openFrom]=CATALOG&cartContext[recommendationType]=REGULAR', {
        method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'X-Requested-With': 'XMLHttpRequest' }, body: form.toString()
      }).then(function (r2) { if (!r2.ok) throw new Error('add ' + r.status + '/' + r2.status); return 'single'; });
    });
  }

  window.__saliAdapter = {
    version: 'shufersal-1',
    loginState: function () {
      return rt.call(B + '/authentication/get-status-includes-otp', { headers: J })
        .then(function (r) { return r.text(); })
        .then(function (t) { return { loggedIn: String(t).trim() === 'true' }; });
    },
    // items: [{id, code, qty}] -> progress messages, then a summary. Adds only what the cart lacks.
    fill: function (a, emit) {
      var items = a.items || [];
      var summary = { added: 0, already: 0, missing: [], errors: 0, method: null };
      return cartLines().then(function (existing) {
        var i = 0;
        function next() {
          if (i >= items.length) return summary;
          var it = items[i++];
          return findByCode(it.code, it.name).then(function (f) {
            var c = f.c;
            if (!c) { summary.missing.push(it.id); emit({ type: 'item', itemId: it.id, status: 'missing', detail: 'תוצאות חיפוש: ' + f.results }); return; }
            if (!c.inStock) { summary.missing.push(it.id); emit({ type: 'item', itemId: it.id, status: 'out', productCode: c.productCode }); return; }
            var have = existing[c.productCode] || 0;
            var need = Math.round((it.qty - have) * 100) / 100;
            if (need <= 0) { summary.already++; emit({ type: 'item', itemId: it.id, status: 'already', productCode: c.productCode, price: c.price }); return; }
            return rt.pause().then(function () { return add(c.productCode, need, c.sellingMethod); }).then(function (how) {
              summary.added++; summary.method = how;
              emit({ type: 'item', itemId: it.id, status: 'added', productCode: c.productCode, qty: need, price: c.price, detail: f.how === 'name' ? 'לפי שם' : '' });
            });
          }).catch(function (e) {
            var m = String(e && e.message || e);
            summary.errors++;
            emit({ type: 'item', itemId: it.id, status: 'error', error: m.slice(0, 80) });
            if (/refused|blocked/.test(m)) throw e; // stop on refusal: never retry around protection
          }).then(next);
        }
        return next();
      });
    },
    candidates: function (a) {
      var q = rt.words(a.name, 3).join(' ');
      if (!q) return [];
      return search(q, 12).then(function (list) {
        return list.filter(function (c) { return c.inStock; }).slice(0, 4);
      });
    },
    addOne: function (a) { return add(a.productCode, a.qty, a.sellingMethod).then(function () { return { ok: true }; }); },
    readCart: function () {
      return rt.call(B + '/cart/cartsummary', { headers: { 'X-Requested-With': 'XMLHttpRequest' } })
        .then(function (r) { return r.text(); })
        .then(function (t) {
          var d = html(t);
          var tot = d.querySelector('.totalPrice, #totalPrice, [class*="totalPrice"]');
          var cnt = d.querySelector('.cartTotalItems, #cartTotalItems, [class*="cartTotalItems"]');
          return { total: tot ? rt.num(tot.textContent) : null, count: cnt ? rt.num(cnt.textContent) : null };
        });
    }
  };
  rt.post({ type: 'adapter', chain: 'shufersal', version: window.__saliAdapter.version });
})();
true;`;
