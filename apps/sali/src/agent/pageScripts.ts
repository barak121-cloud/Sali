// Scripts injected into the chain's page in the Android WebView (M0 spike b).
// They report labels and booleans only: never page text, names, addresses or prices
// of the user's account, so the log can be copied out safely.
import { BLOCKED_LABEL } from "@sali/core";

/** Runs before every page: blocks clicks on payment/order/account controls, user or script. */
export function pageGuardScript(): string {
  return `
(function(){
  if (window.__saliGuard) return; window.__saliGuard = true;
  var BLOCK = ${JSON.stringify(BLOCKED_LABEL)};
  function labelOf(el){ return ((el.getAttribute && (el.getAttribute('aria-label')||'')) + ' ' + (el.innerText||el.value||'')).toLowerCase().replace(/\\s+/g,' ').trim(); }
  function blocked(label){
    var words = label.split(/[^\\p{L}\\p{N}]+/u);
    return BLOCK.some(function(w){ return w.indexOf(' ')>=0 ? label.indexOf(w)>=0 : words.indexOf(w)>=0; });
  }
  document.addEventListener('click', function(e){
    var el = e.target && e.target.closest ? e.target.closest('button,a,[role=button],input[type=submit]') : null;
    if (!el) return;
    var label = labelOf(el).slice(0,80);
    if (label && blocked(label)) {
      e.preventDefault(); e.stopPropagation(); e.stopImmediatePropagation();
      window.ReactNativeWebView && window.ReactNativeWebView.postMessage(JSON.stringify({type:'blocked', label: label, n: window.__saliNonce}));
    }
  }, true);
})(); true;`;
}

/** Cookie banner (rule 7): reject non-essential if offered, otherwise accept. */
export const cookieScript = `
(function(){
  function txt(el){ return (el.innerText||el.value||el.getAttribute('aria-label')||'').trim(); }
  var REJECT = ['דחה','דחייה','דחיית','סירוב','רק הכרחיות','הכרחיות בלבד','reject','decline','only necessary'];
  var ACCEPT = ['אישור','אני מאשר','מאשר','קבל','הסכמה','מסכים','הבנתי','accept','agree','ok'];
  var banners = Array.prototype.slice.call(document.querySelectorAll('div,section,aside,dialog,footer')).filter(function(el){
    var t = (el.innerText||'').toLowerCase();
    return (t.indexOf('עוגיות')>=0 || t.indexOf('cookie')>=0) && t.length < 1500 && el.offsetParent !== null;
  });
  var result = {type:'cookies', banner: banners.length>0, action:'none'};
  for (var i=0;i<banners.length && result.action==='none';i++){
    var btns = Array.prototype.slice.call(banners[i].querySelectorAll('button,a,[role=button]'));
    var pick = btns.find(function(b){ var t=txt(b).toLowerCase(); return REJECT.some(function(w){return t.indexOf(w)>=0;}); });
    var kind = 'reject';
    if (!pick) { pick = btns.find(function(b){ var t=txt(b).toLowerCase(); return t.length<30 && ACCEPT.some(function(w){return t.indexOf(w)>=0;}); }); kind='accept'; }
    if (pick) { pick.click(); result.action = kind; result.label = txt(pick).slice(0,40); }
  }
  window.ReactNativeWebView.postMessage(JSON.stringify(result));
})(); true;`;

/** Login state guess: booleans only. */
export const loginStateScript = `
(function(){
  var t = (document.body && document.body.innerText || '');
  var out = /התנתק|יציאה מהחשבון|החשבון שלי|האזור האישי/.test(t);
  var inn = /התחברות|כניסה לחשבון|התחבר|הרשמה/.test(t);
  window.ReactNativeWebView.postMessage(JSON.stringify({type:'login', loggedIn: out ? true : (inn ? false : null)}));
})(); true;`;

/** After a search page loads: is the product there, and is there an add-to-cart control? */
export function findProductScript(code: string, nameWords: string[]): string {
  return `
(function(){
  var code = ${JSON.stringify(code)}, words = ${JSON.stringify(nameWords)};
  var t = (document.body && document.body.innerText || '');
  var foundCode = document.documentElement.innerHTML.indexOf(code) >= 0;
  var foundName = words.length>0 && words.every(function(w){ return t.indexOf(w)>=0; });
  var ADD = ['הוספה לסל','הוסף לסל','הוספה לעגלה','הוסף לעגלה','להוספה','add to cart'];
  var btns = Array.prototype.slice.call(document.querySelectorAll('button,a,[role=button]')).filter(function(b){
    var l = ((b.getAttribute('aria-label')||'') + ' ' + (b.innerText||'')).toLowerCase();
    return ADD.some(function(w){ return l.indexOf(w)>=0; }) && b.offsetParent !== null;
  });
  window.ReactNativeWebView.postMessage(JSON.stringify({type:'product', foundCode: foundCode, foundName: foundName, addButtons: btns.length,
    addLabel: btns[0] ? ((btns[0].getAttribute('aria-label')||btns[0].innerText||'').trim().slice(0,40)) : null}));
})(); true;`;
}

/** Click the first add-to-cart control (the in-page guard still applies). */
export const clickAddScript = `
(function(){
  var ADD = ['הוספה לסל','הוסף לסל','הוספה לעגלה','הוסף לעגלה','להוספה','add to cart'];
  var b = Array.prototype.slice.call(document.querySelectorAll('button,a,[role=button]')).find(function(b){
    var l = ((b.getAttribute('aria-label')||'') + ' ' + (b.innerText||'')).toLowerCase();
    return ADD.some(function(w){ return l.indexOf(w)>=0; }) && b.offsetParent !== null;
  });
  if (b) b.click();
  setTimeout(function(){
    var badge = Array.prototype.slice.call(document.querySelectorAll('[class*=cart] , [class*=Cart], [id*=cart]')).map(function(e){ return (e.innerText||'').trim(); })
      .filter(function(s){ return /^\\d{1,3}$/.test(s); });
    window.ReactNativeWebView.postMessage(JSON.stringify({type:'added', clicked: !!b, cartBadge: badge[0] || null}));
  }, 2500);
})(); true;`;

export function searchUrl(chainId: string, code: string): string {
  if (chainId === "shufersal") return `https://www.shufersal.co.il/online/he/search?text=${encodeURIComponent(code)}`;
  return `https://www.rami-levy.co.il/he/online/search?q=${encodeURIComponent(code)}`;
}
