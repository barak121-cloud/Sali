// Shared in-page runtime for every chain adapter. Plain ES2017, no dependencies,
// so the same text runs in the Android WebView and (later) in the iPhone shortcut.
// Rules enforced here, inside the page, on top of the app-side guard:
//  - only allowlisted same-origin paths can be requested (no checkout, payment, account);
//  - one request at a time, with a human pause between cart writes;
//  - messages carry codes, quantities, prices and statuses only: no names of the user,
//    no address, no order numbers, no page text.

export const RUNTIME = String.raw`
(function () {
  if (window.__saliRuntime) return;
  var BLOCK = /(checkout|payment|\/pay(\/|$|\?)|order[-_\/]?(confirm|summary|complete|submit)|place[-_]?order|thank[-_]?you|credit|wallet|\/account\/(edit|delete|password|address)|register|signup)/i;
  var rt = {
    allow: [],
    // Every message carries the session nonce the app injected into this page (main frame only),
    // so the app can drop messages that an ad or other iframe posts through the same bridge.
    post: function (msg) {
      try { msg.n = window.__saliNonce; window.ReactNativeWebView.postMessage(JSON.stringify(msg)); } catch (e) {}
    },
    sleep: function (ms) { return new Promise(function (r) { setTimeout(r, ms); }); },
    pause: function () { return rt.sleep(450 + Math.floor(Math.random() * 500)); },
    call: function (path, opts) {
      var p = String(path);
      var ok = rt.allow.some(function (re) { return re.test(p.split('?')[0]); });
      if (!ok || BLOCK.test(p)) return Promise.reject(new Error('blocked-path ' + p.split('?')[0]));
      opts = opts || {};
      opts.credentials = 'include';
      return fetch(p, opts);
    },
    // Price files pad a chain's short internal codes (produce, bakery) to 13 digits:
    // "7290000000100" is the site's "100". Other codes stay whole.
    short: function (code) {
      var c = String(code || '');
      return /^7290000\d{6}$/.test(c) ? String(Number(c.slice(7))) : c;
    },
    num: function (s) {
      if (s == null) return null;
      var m = String(s).replace(/,/g, '').match(/-?\d+(\.\d+)?/);
      return m ? Number(m[0]) : null;
    },
    words: function (s, n) {
      return String(s || '').replace(/["'״׳]/g, '').split(/\s+/).filter(function (w) { return w.length > 1 && !/^\d+$/.test(w); }).slice(0, n || 3);
    },
    // Search words for a product name or a product type: no sizes, units, numbers or separators.
    // "לחם כוסמין · 700 גרם" -> ["לחם", "כוסמין"]; "ברוקולי קפוא 600 גרם" -> ["ברוקולי", "קפוא"].
    query: function (s, n) {
      var UNIT = /^(גרם|גר|ג|גר'|ג'|קג|ק"ג|קילו|ליטר|ל|ל'|מל|מ"ל|מ'ל|יח|יח'|יחידות|יחידה|מארז|שקית|קרטון|בקבוק|פחית|x|X|\*|·|-|\+)$/;
      return String(s || '').replace(/[·•|]/g, ' ').replace(/(\d)([א-ת])/g, '$1 $2').split(/\s+/)
        .map(function (w) { return w.replace(/^[("']+|[)"',.]+$/g, ''); })
        .filter(function (w) { return w && !UNIT.test(w) && !/\d/.test(w); })
        .slice(0, n || 3);
    },
    // Results that really are the asked product kind: the first search word must appear in the
    // name; more matching words rank higher. "ברוקולי קפוא" never returns frozen meat.
    rank: function (words, list, nameOf) {
      if (!words.length) return [];
      var clean = function (x) { return String(x || '').replace(/["'״׳]/g, ''); };
      return list.map(function (c) {
        var name = clean(nameOf(c));
        var hits = words.filter(function (w) { return name.indexOf(clean(w)) >= 0; }).length;
        // "לחם כוסמין" before "פירורי לחם כוסמין": a name that starts with the kind ranks first.
        var lead = name.trim().indexOf(clean(words[0])) === 0 ? 1 : 0;
        return { c: c, head: name.indexOf(clean(words[0])) >= 0, hits: hits, lead: lead };
      }).filter(function (x) { return x.head; })
        .sort(function (a, b) { return (b.lead - a.lead) || (b.hits - a.hits); })
        .map(function (x) { return x.c; });
    },
    // Same product by name when the site's code differs from the barcode in the price file:
    // at least two meaningful words in common (or all of them, for one-word names).
    similar: function (a, b) {
      var A = rt.words(a, 6).map(function (w) { return w.replace(/[^\u05D0-\u05EAa-zA-Z0-9%]/g, ''); }).filter(function (w) { return w.length > 1; });
      var B = String(b || '').replace(/["'״׳]/g, '');
      var hits = A.filter(function (w) { return B.indexOf(w) >= 0; }).length;
      return A.length > 0 && hits >= Math.min(2, A.length);
    }
  };
  window.__saliRuntime = rt;
  window.__sali = window.__sali || {};
  window.__sali.cmd = function (c) {
    var a = window.__saliAdapter;
    if (!a) { rt.post({ type: 'error', id: c.id, error: 'no-adapter' }); return; }
    var fn = a[c.op];
    if (!fn) { rt.post({ type: 'error', id: c.id, error: 'unknown-op ' + c.op }); return; }
    Promise.resolve().then(function () { return fn(c.args || {}, function (m) { m.id = c.id; rt.post(m); }); })
      .then(function (res) { rt.post({ type: 'result', id: c.id, op: c.op, result: res }); })
      .catch(function (e) { rt.post({ type: 'error', id: c.id, op: c.op, error: String(e && e.message || e).slice(0, 160) }); });
  };
})();
true;`;
