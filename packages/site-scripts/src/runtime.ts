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
    post: function (msg) {
      try { window.ReactNativeWebView.postMessage(JSON.stringify(msg)); } catch (e) {}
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
    num: function (s) {
      if (s == null) return null;
      var m = String(s).replace(/,/g, '').match(/-?\d+(\.\d+)?/);
      return m ? Number(m[0]) : null;
    },
    words: function (s, n) {
      return String(s || '').replace(/["'״׳]/g, '').split(/\s+/).filter(function (w) { return w.length > 1 && !/^\d+$/.test(w); }).slice(0, n || 3);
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
