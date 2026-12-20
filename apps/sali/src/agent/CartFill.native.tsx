import { useSafeAreaInsets } from "react-native-safe-area-context";
// Android cart fill (CRT): the chain's own site in a WebView with the user's own login.
// Adds every basket item with its quantity, offers an approved substitute for a missing
// item, reads the cart total and compares it with the quote, then stops before payment.
import React, { useEffect, useMemo, useRef, useState } from "react";
import { Pressable, ScrollView, TextInput, useWindowDimensions, View } from "react-native";
import { WebView as RNWebView, type WebViewMessageEvent } from "react-native-webview";
import * as Clipboard from "expo-clipboard";
import { Check, CircleAlert, CircleX, Loader } from "lucide-react-native";
import { chainHosts, chainNames, config, formatILS, guard, isSharedBarcode, type BasketItem } from "@sali/core";
import { forgetSubstitute, loadMemory, rememberSubstitute } from "@/bot/memory";
import { logProblem } from "@/diag/errorLog";
import { adapterFor, fillStartUrl, preloadFor } from "@sali/site-scripts";
import { useApp } from "@/state/AppState";
import { Banner, Card, PrimaryButton, QtyStepper, Separator, T, TextButton } from "@/components/ui";
import { space, useColors } from "@/theme";
import { pageGuardScript } from "./pageScripts";

const WebView = RNWebView as unknown as React.ComponentType<any>;
type Handle = { injectJavaScript: (js: string) => void; stopLoading: () => void };
type ItemStatus = "pending" | "added" | "already" | "missing" | "out" | "error" | "substituted";
interface Candidate { productCode: string; name: string; price: number | null; sellingMethod?: string; raw?: unknown }
type Phase = "loading" | "login" | "ready" | "filling" | "confirm-replace" | "review" | "checking" | "done" | "stopped";

export default function CartFill({ chainId, splitPart = false, saveOnly = false, deliveryOnly = false }: { chainId: string; splitPart?: boolean; saveOnly?: boolean; deliveryOnly?: boolean }) {
  const { height: windowHeight } = useWindowDimensions();
  const c = useColors();
  const insets = useSafeAreaInsets();
  const { basket, quote, setQty: setBasketQty, saveCartAsBasket, replaceBasket, setFillActive, freshSplit } = useApp();
  // Split basket: only the items that come by delivery (the fresh ones are bought in person).
  const deliveryIds = deliveryOnly ? new Set(freshSplit?.deliveryItemIds ?? []) : null;
  // The automatic price collection waits while a store site is open here (it would slow the page).
  useEffect(() => {
    setFillActive(true);
    return () => setFillActive(false);
  }, [setFillActive]);
  // Remounting the WebView (new key) brings it back to the start page after a refused load.
  const [webKey, setWebKey] = useState(0);
  const [saved, setSaved] = useState<{ text: string; previous: BasketItem[] } | null>(null);
  const web = useRef<Handle>(null);
  const seq = useRef(1);
  const pending = useRef(new Map<number, (m: any) => void>());
  const started = useRef(0);
  const [phase, setPhase] = useState<Phase>("loading");
  const [status, setStatus] = useState<Record<string, ItemStatus>>({});
  const [log, setLog] = useState<string[]>([]);
  const [cands, setCands] = useState<Record<string, Candidate[] | "loading" | "none">>({});
  const [queries, setQueries] = useState<Record<string, string>>({});
  // The product the user approved instead of a missing one, so it can be changed later.
  const [subst, setSubst] = useState<Record<string, Candidate>>({});
  // What the site's cart held before Sali added anything, and how much of each line was there.
  const baseline = useRef<number | null>(null);
  const had = useRef<Record<string, number>>({});
  // After the fill: the site product of each line, its quantity now, and products added by hand.
  const [codes, setCodes] = useState<Record<string, string>>({});
  const [qtyNow, setQtyNow] = useState<Record<string, number>>({});
  const [extras, setExtras] = useState<(Candidate & { qty: number })[]>([]);
  const [extraQuery, setExtraQuery] = useState("");
  const [extraHits, setExtraHits] = useState<Candidate[] | "loading" | "none" | null>(null);
  // "list": the list above the site (default); "site": the site on the whole screen, for checking.
  const [view, setView] = useState<"list" | "site">("list");
  const [cart, setCart] = useState<{ total: number | null; subtotal?: number | null; count: number | null } | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [needsArea, setNeedsArea] = useState(false);

  const storeQuote = quote?.stores.find((s) => s.chainId === chainId);
  // In a split, this store fills only its own part of the basket.
  const partIds = splitPart ? quote?.split?.parts.find((p) => p.chainId === chainId)?.itemIds : undefined;
  const items = useMemo(
    () =>
      basket
        .filter((b) => !splitPart || (partIds ?? []).includes(b.id))
        .filter((b) => !deliveryIds || deliveryIds.has(b.id))
        .map((b) => {
          // "No brand preference" items fill with the product the quote chose in this store.
          const chosen = storeQuote?.lines.find((l) => l.itemId === b.id)?.match;
          // query: what a substitute should be — the type label for "no brand" items, else the product name.
          return { id: b.id, code: chosen?.code ?? b.code, qty: b.qty, name: chosen?.name ?? b.name, query: b.name, codeChain: chosen ? (isSharedBarcode(chosen.code) ? undefined : chainId) : b.codeChain };
        })
        .filter((b) => b.qty > 0 && b.code && (isSharedBarcode(b.code) || b.codeChain === chainId)),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [basket, chainId, storeQuote, splitPart, partIds, deliveryOnly, freshSplit],
  );
  const expectedFor = (id: string) => storeQuote?.lines.find((l) => l.itemId === id && !l.missing)?.amount ?? 0;

  const add = (line: string) => {
    const s = started.current ? ((Date.now() - started.current) / 1000).toFixed(1) : "0.0";
    setLog((l) => [...l, `${s}s ${line}`]);
  };

  // Session nonce for the page bridge (see onMessage). Not secret from the chain's own page,
  // only from cross-origin iframes, which cannot read the main frame's variables.
  const nonce = useRef(`${Math.random().toString(36).slice(2)}${Date.now().toString(36)}${Math.random().toString(36).slice(2)}`).current;
  const nonceJs = `window.__saliNonce=${JSON.stringify(nonce)};`;

  const hostsJson = JSON.stringify(chainHosts[chainId] ?? []);
  /** Runs `js` only when the main page is on this chain's own host (rule 8). */
  const onChainHost = (js: string) => `if (${hostsJson}.indexOf(location.hostname) >= 0) {\n${js}\n}\ntrue;`;

  function send(op: string, args: object = {}): Promise<any> {
    const id = seq.current++;
    // A fill may take minutes; any other step gets a minute. A page that reloads in the middle
    // answers every open step with an error (see onLoadStart), so nothing waits forever.
    const ms = op === "fill" ? 15 * 60_000 : 60_000;
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        if (pending.current.delete(id)) {
          logProblem(`מילוי ${chainNames[chainId]}`, `${op}: לא ענה בזמן`);
          resolve({ type: "error", id, error: "timeout" });
        }
      }, ms);
      pending.current.set(id, (m) => {
        clearTimeout(timer);
        resolve(m);
      });
      web.current?.injectJavaScript(`window.__sali && window.__sali.cmd(${JSON.stringify({ id, op, args })}); true;`);
    });
  }

  function failPending(error: string) {
    for (const [id, r] of pending.current) r({ type: "error", id, error });
    pending.current.clear();
  }

  const onMessage = async (e: WebViewMessageEvent) => {
    let m: any;
    try {
      m = JSON.parse(e.nativeEvent.data);
    } catch {
      return;
    }
    // Only messages from Sali's own scripts in the main frame carry this session's nonce;
    // anything an iframe (ads, widgets) posts through the bridge is ignored.
    if (!m || m.n !== nonce) return;
    if (m.type === "blocked") {
      setNotice("סלי לא לוחץ על תשלום, אישור הזמנה או הגדרות חשבון. את זה עושים באתר או באפליקציה של הרשת.");
      return;
    }
    if (m.type === "adapter") {
      const r = await send("loginState");
      const loggedIn = r?.result?.loggedIn === true;
      // Some sites (Carrefour) keep a visitor's cart once a delivery city is chosen.
      const canFill = loggedIn || r?.result?.canFill === true;
      setNeedsArea(r?.result?.needs === "area" || r?.result?.needs === "address");
      add(`אתר נטען (${m.version}) · מחובר: ${loggedIn ? "כן" : r?.result?.loggedIn === false ? "לא" : "לא ברור"}${!loggedIn && canFill ? " · אפשר למלא כאורח" : ""}${r?.error ? ` · ${r.error}` : ""}`);
      setPhase((p) => (p === "loading" || p === "login" ? (canFill ? "ready" : "login") : p));
      return;
    }
    if (m.type === "item") {
      setStatus((s) => ({ ...s, [m.itemId]: m.status }));
      if (typeof m.had === "number") had.current[m.itemId] = m.had;
      if (m.productCode && ["added", "already"].includes(m.status)) setCodes((x) => ({ ...x, [m.itemId]: String(m.productCode) }));
      const name = items.find((i) => i.id === m.itemId)?.name ?? m.itemId;
      add(`${name}: ${m.status}${m.detail ? ` · ${m.detail}` : ""}${m.error ? ` (${m.error})` : ""}`);
      return;
    }
    if (m.type === "result" || m.type === "error") {
      const r = pending.current.get(m.id);
      if (r) {
        pending.current.delete(m.id);
        r(m);
      }
    }
  };

  const running = useRef(false);
  async function startFill(allowReplace = false) {
    if (running.current) return; // a second tap must never start a parallel fill
    running.current = true;
    try {
      await runFill(allowReplace);
    } finally {
      running.current = false;
    }
  }

  async function runFill(allowReplace: boolean) {
    started.current = started.current || Date.now();
    setPhase("filling");
    // The cart before filling, so the check compares only what Sali added.
    const before = await send("readCart");
    baseline.current = before.type === "result" ? before.result?.subtotal ?? before.result?.total ?? null : null;
    add(`עגלה לפני המילוי: ${baseline.current ?? "לא נקרא"}`);
    setStatus(Object.fromEntries(items.map((i) => [i.id, "pending" as ItemStatus])));
    add(`מילוי ב${chainNames[chainId]}: ${items.length} פריטים`);
    const r = await send("fill", { items: items.map(({ id, code, qty, name }) => ({ id, code, qty, name })), allowReplace });
    if (r.type === "error") {
      add(`נעצר: ${r.error}`);
      setNotice(
        /refused/.test(r.error)
          ? "האתר עצר את הבקשות. סלי לא מנסה לעקוף חסימות. אפשר לנסות שוב מאוחר יותר או להמשיך ידנית באתר."
          : /not-ready/.test(r.error)
            ? "צריך להתחבר לאתר ולעבור עמוד אחד בתוכו, ואז להתחיל שוב."
            : `המילוי נעצר: ${r.error}`,
      );
      setPhase("stopped");
      return;
    }
    if (r.result?.needsConfirm === "replace-cart") {
      setPhase("confirm-replace");
      return;
    }
    add(`הסתיים: נוספו ${r.result?.added ?? 0}, כבר היו ${r.result?.already ?? 0}, חסרים ${r.result?.missing?.length ?? 0}, שגיאות ${r.result?.errors ?? 0}`);
    if (r.result?.notKept) {
      setNotice("האתר אישר את ההוספות אבל לא שמר אותן בעגלה. בדרך כלל זה קורה כשלא מחוברים לחשבון או כשהחיבור פג. כדאי להתחבר באתר ולהתחיל שוב.");
    } else if (!r.result?.added && !r.result?.already) {
      setNotice("לא נוסף אף פריט. לחצו על \"העתקת יומן\" למטה ושלחו לי את היומן, כדי שאבין מה האתר החזיר.");
    }
    await applyApprovedSubstitutes((r.result?.missing ?? []) as string[]);
    setPhase("review");
  }

  async function findCandidates(id: string, query?: string) {
    const it = items.find((i) => i.id === id);
    if (!it) return;
    const q = (query ?? queries[id] ?? it.query ?? it.name).trim();
    setQueries((x) => ({ ...x, [id]: q }));
    setCands((x) => ({ ...x, [id]: "loading" }));
    const r = await send("candidates", { name: it.name, query: q });
    const list: Candidate[] = r.type === "result" ? r.result ?? [] : [];
    setCands((x) => ({ ...x, [id]: list.length ? list : "none" }));
  }

  async function approve(id: string, cand: Candidate) {
    const it = items.find((i) => i.id === id);
    if (!it) return;
    const g = guard({ chainId, kind: "click", url: fillStartUrl[chainId], label: "הוספה לסל" });
    if (!g.allowed) return;
    const r = await send("addOne", { productCode: cand.productCode, qty: it.qty, sellingMethod: cand.sellingMethod, name: cand.name, raw: cand.raw });
    if (r.type === "result" && r.result?.ok !== false) {
      setStatus((s) => ({ ...s, [id]: "substituted" }));
      setSubst((x) => ({ ...x, [id]: cand }));
      setCodes((x) => ({ ...x, [id]: cand.productCode }));
      // Learned: next time this item is missing here, the same substitute goes in by itself.
      void rememberSubstitute(chainId, it.code, { productCode: cand.productCode, name: cand.name });
      setCands((x) => {
        const { [id]: _, ...rest } = x;
        return rest;
      });
      add(`חלופה נוספה באישור: ${cand.name}`);
    } else add(`חלופה לא נוספה: ${r.error ?? "לא התקבלה"}`);
  }

  // Substitutes the user approved in an earlier fill go in by themselves (CRT: approved groups).
  async function applyApprovedSubstitutes(missing: string[]) {
    if (!missing.length) return;
    const mem = await loadMemory();
    const known = mem.approvedSubs[chainId] ?? {};
    for (const id of missing) {
      const it = items.find((i) => i.id === id);
      const sub = it ? known[it.code] : undefined;
      if (!it || !sub) continue;
      const found = await send("candidates", { name: sub.name, query: sub.name });
      const cand = (found.type === "result" ? (found.result as Candidate[]) : []).find((x) => x.productCode === sub.productCode);
      if (!cand) {
        add(`${it.name}: החלופה שאישרת בעבר לא נמצאה עכשיו`);
        continue;
      }
      const r = await send("addOne", { productCode: cand.productCode, qty: it.qty, sellingMethod: cand.sellingMethod, name: cand.name, raw: cand.raw });
      if (r.type === "result" && r.result?.ok !== false) {
        setStatus((s) => ({ ...s, [id]: "substituted" }));
        setSubst((x) => ({ ...x, [id]: cand }));
        setCodes((x) => ({ ...x, [id]: cand.productCode }));
        add(`${it.name}: נוספה החלופה שאישרת בעבר (${cand.name})`);
      }
    }
  }

  // "Save the site's cart as my basket" (bot card or button): the next fill is immediate.
  async function saveAsBasket() {
    const r = await send("cartLines");
    if (r.type !== "result" || !Array.isArray(r.result)) {
      setNotice(`לא הצלחתי לקרוא את העגלה באתר${r.error ? ` (${r.error})` : ""}. ודאו שאתם מחוברים ונסו שוב.`);
      return;
    }
    const res = saveCartAsBasket(r.result as { barcode: string; name: string; qty: number }[]);
    const text = `הסל עודכן לפי העגלה ב${chainNames[chainId]}: ${res.updated} כמויות שונו, ${res.added} נוספו, ${res.zeroed} קיבלו כמות 0.`;
    setSaved({ text, previous: res.previous });
    add(text);
  }

  // Change an approved substitute: remove it from the site's cart and search again.
  async function undoSubstitute(id: string) {
    const cand = subst[id];
    if (!cand) return;
    const r = await send("removeOne", { productCode: cand.productCode, sellingMethod: cand.sellingMethod });
    if (r.type === "result" && r.result?.ok !== false) {
      setSubst((x) => {
        const { [id]: _, ...rest } = x;
        return rest;
      });
      setStatus((s) => ({ ...s, [id]: "missing" }));
      const orig = items.find((i) => i.id === id);
      if (orig) void forgetSubstitute(chainId, orig.code);
      setCodes((x) => {
        const { [id]: _, ...rest } = x;
        return rest;
      });
      add(`חלופה הוסרה: ${cand.name}`);
      void findCandidates(id);
    } else add(`החלופה לא הוסרה: ${r.error ?? "לא התקבלה"}`);
  }

  // Change a line's quantity on the site after the fill; the basket follows for basket items.
  async function changeLine(id: string, qty: number) {
    const code = codes[id];
    const it = items.find((i) => i.id === id);
    if (!code || !it || qty < 0) return;
    const r = await send("changeQty", { productCode: code, qty });
    if (r.type === "result" && r.result?.ok !== false) {
      setQtyNow((x) => ({ ...x, [id]: qty }));
      if (qty > 0) setBasketQty(id, qty);
      add(`${it.name}: כמות ${qty}`);
      setCart(null);
    } else add(`הכמות לא שונתה: ${r.error ?? "לא התקבלה"}`);
  }

  async function searchExtra() {
    const q = extraQuery.trim();
    if (!q) return;
    setExtraHits("loading");
    const r = await send("candidates", { name: q, query: q });
    const list: Candidate[] = r.type === "result" ? r.result ?? [] : [];
    setExtraHits(list.length ? list : "none");
  }

  // A product the user adds by hand after the fill: only to the site's cart, not to the basket.
  async function addExtra(cand: Candidate) {
    const g = guard({ chainId, kind: "click", url: fillStartUrl[chainId], label: "הוספה לסל" });
    if (!g.allowed) return;
    const r = await send("addOne", { productCode: cand.productCode, qty: 1, sellingMethod: cand.sellingMethod, name: cand.name, raw: cand.raw });
    if (r.type === "result" && r.result?.ok !== false) {
      setExtras((x) => (x.some((e) => e.productCode === cand.productCode) ? x : [...x, { ...cand, qty: 1 }]));
      setExtraHits(null);
      setExtraQuery("");
      setCart(null);
      add(`נוסף ידנית: ${cand.name}`);
    } else add(`לא נוסף: ${r.error ?? "לא התקבלה"}`);
  }

  async function changeExtra(code: string, qty: number) {
    const e = extras.find((x) => x.productCode === code);
    if (!e) return;
    const r = await send("changeQty", { productCode: code, qty, sellingMethod: e.sellingMethod });
    if (r.type === "result" && r.result?.ok !== false) {
      setExtras((x) => (qty > 0 ? x.map((y) => (y.productCode === code ? { ...y, qty } : y)) : x.filter((y) => y.productCode !== code)));
      setCart(null);
    } else add(`הכמות לא שונתה: ${r.error ?? "לא התקבלה"}`);
  }

  async function checkTotal() {
    setPhase("checking");
    const r = await send("readCart");
    const res = r.type === "result" ? r.result : null;
    setCart(res);
    add(`סכום עגלה: מוצרים ${res?.subtotal ?? "?"} · לתשלום ${res?.total ?? "לא נקרא"} · שורות ${res?.count ?? "?"}`);
    setPhase("done");
  }

  // Expected = what Sali put in: the quote's price for the part of each line it added,
  // plus each approved substitute at its site price. Lines that were already there add nothing.
  const expected = items.reduce((sum, i) => {
    const q = qtyNow[i.id] ?? i.qty;
    if (status[i.id] === "added" || (status[i.id] === "already" && qtyNow[i.id] != null)) {
      const unit = i.qty > 0 ? expectedFor(i.id) / i.qty : 0;
      return sum + unit * Math.max(0, q - (had.current[i.id] ?? 0));
    }
    if (status[i.id] === "substituted" && subst[i.id]?.price != null) return sum + (subst[i.id].price as number) * q;
    return sum;
  }, 0) + extras.reduce((sum, e) => sum + (e.price ?? 0) * e.qty, 0);
  // Compare products with products: the site's "to pay" line also carries delivery and service fees,
  // and only what changed since the fill started counts.
  const siteNow = cart?.subtotal ?? cart?.total ?? null;
  const siteAmount = siteNow != null ? Math.round((siteNow - (baseline.current ?? 0)) * 100) / 100 : null;
  const gap = siteAmount != null ? siteAmount - expected : null;
  const tolerance = Math.max(config.cartToleranceIls, expected * config.cartTolerancePct);
  const missingIds = items.filter((i) => ["missing", "out"].includes(status[i.id])).map((i) => i.id);
  const doneCount = items.filter((i) => status[i.id] && status[i.id] !== "pending").length;

  const icon = (s: ItemStatus | undefined) =>
    s === "added" || s === "already" || s === "substituted" ? <Check size={18} color={c.savings} />
    : s === "missing" || s === "out" ? <CircleAlert size={18} color={c.warning} />
    : s === "error" ? <CircleX size={18} color={c.critical} />
    : s === "pending" ? <Loader size={18} color={c.textSecondary} /> : null;

  const statusText: Record<ItemStatus, string> = {
    pending: "ממתין", added: "נוסף", already: "כבר בעגלה", missing: "לא נמצא באתר", out: "אזל במלאי", error: "שגיאה", substituted: "הוחלף באישורך",
  };

  if (!adapterFor(chainId)) {
    return (
      <View style={{ padding: space.l }}>
        <Banner tone="warning">מילוי אוטומטי ב{chainNames[chainId] ?? chainId} עוד לא נתמך.</Banner>
      </View>
    );
  }

  return (
    <View style={{ flex: 1 }}>
      <View style={{ flexDirection: "row", justifyContent: "flex-end", paddingHorizontal: space.m, paddingTop: space.xs }}>
        <TextButton
          title={view === "site" ? "חזרה לרשימה" : "האתר במסך מלא"}
          onPress={() => setView((v) => (v === "site" ? "list" : "site"))}
        />
      </View>
      <ScrollView
        style={view === "site" ? { height: 0, maxHeight: 0 } : { maxHeight: phase === "loading" || phase === "login" ? 160 : Math.round(windowHeight * 0.5) }}
        contentContainerStyle={{ padding: space.m, gap: space.s }}
      >
        {notice && <Banner tone="warning">{notice}</Banner>}
        {(phase === "loading" || phase === "login") && (
          <T variant="subheadline" color={c.textSecondary}>
            {phase === "loading"
              ? "פותח את האתר…"
              : needsArea
                ? "קבעו באתר לאן שולחים (עיר או כתובת, בחלון שהאתר פותח או בסמל המשלוח), עברו עמוד אחד ולחצו על התחלה. אפשר גם להתחבר."
                : "התחברו לאתר בחלון למטה. אחרי ההתחברות, עברו עמוד אחד באתר ולחצו על התחלה."}
          </T>
        )}
        {phase === "confirm-replace" && (
          <Card style={{ padding: space.l, gap: space.s }}>
            <T variant="headline">להחליף את העגלה באתר?</T>
            <T variant="subheadline" color={c.textSecondary}>
              ב{chainNames[chainId]} העגלה נשמרת כולה בבת אחת, וסלי לא הצליח לקרוא מה יש בה עכשיו. אם תמשיך, העגלה באתר תכיל רק את הסל של סלי.
            </T>
            <PrimaryButton title="כן, להחליף" onPress={() => void startFill(true)} />
            <TextButton title="ביטול" onPress={() => setPhase("ready")} />
          </Card>
        )}
        {(phase === "ready" || phase === "login") && !saveOnly && (
          <PrimaryButton title={`התחלת מילוי (${items.length} פריטים)`} disabled={!items.length} onPress={() => void startFill()} />
        )}
        {(phase === "ready" || phase === "login") && saveOnly && !saved && (
          <PrimaryButton title={`שמירת העגלה ב${chainNames[chainId]} כסל`} onPress={() => void saveAsBasket()} />
        )}
        {(phase === "review" || phase === "done") && !saved && (
          <TextButton title={`שמירת העגלה ב${chainNames[chainId]} כסל של סלי`} onPress={() => void saveAsBasket()} />
        )}
        {saved && (
          <Card style={{ padding: space.m, gap: space.xs }}>
            <T variant="subheadline">{saved.text}</T>
            <TextButton
              title="ביטול"
              onPress={() => {
                replaceBasket(saved.previous);
                setSaved(null);
                add("שמירת הסל בוטלה");
              }}
            />
          </Card>
        )}
        {phase !== "loading" && phase !== "login" && phase !== "ready" && (
          <>
            <View style={{ height: 4, borderRadius: 2, backgroundColor: c.separator }}>
              <View style={{ height: 4, borderRadius: 2, backgroundColor: c.tint, width: `${items.length ? (doneCount / items.length) * 100 : 0}%` }} />
            </View>
            <Card>
              {items.map((it, i) => (
                <View key={it.id}>
                  <View style={{ flexDirection: "row", alignItems: "center", gap: space.m, paddingHorizontal: space.l, paddingVertical: space.s }}>
                    {icon(status[it.id])}
                    <View style={{ flex: 1 }}>
                      <T numberOfLines={1}>{it.name}</T>
                      <T variant="footnote" color={c.textSecondary}>
                        {statusText[status[it.id] ?? "pending"]} · {it.qty}
                      </T>
                    </View>
                    {phase === "review" && ["missing", "out"].includes(status[it.id]) && cands[it.id] === undefined && (
                      <TextButton title="חלופה" onPress={() => void findCandidates(it.id)} />
                    )}
                    {(phase === "review" || phase === "done") && status[it.id] === "substituted" && (
                      <TextButton title="שינוי" onPress={() => void undoSubstitute(it.id)} />
                    )}
                    {(phase === "review" || phase === "done") && codes[it.id] && ["added", "already", "substituted"].includes(status[it.id] ?? "") && (
                      <QtyStepper value={qtyNow[it.id] ?? it.qty} onChange={(v) => void changeLine(it.id, v)} />
                    )}
                  </View>
                  {status[it.id] === "substituted" && subst[it.id] && (
                    <T variant="footnote" color={c.textSecondary} style={{ paddingHorizontal: space.xxxl, paddingBottom: space.s }} numberOfLines={2}>
                      במקום: {subst[it.id].name}
                      {subst[it.id].price != null ? ` · ${formatILS(subst[it.id].price as number)}` : ""}
                    </T>
                  )}
                  {cands[it.id] !== undefined && status[it.id] !== "substituted" && (
                    <View style={{ paddingHorizontal: space.xxxl, paddingBottom: space.s, gap: space.xs }}>
                      <View style={{ flexDirection: "row", gap: space.s, alignItems: "center" }}>
                        <TextInput
                          value={queries[it.id] ?? ""}
                          onChangeText={(t) => setQueries((x) => ({ ...x, [it.id]: t }))}
                          onSubmitEditing={() => void findCandidates(it.id, queries[it.id])}
                          placeholder="חיפוש מוצר באתר"
                          placeholderTextColor={c.textSecondary}
                          returnKeyType="search"
                          style={{ flex: 1, color: c.textPrimary, borderBottomWidth: 1, borderColor: c.separator, paddingVertical: 4, textAlign: "right" }}
                        />
                        <TextButton title="חיפוש" onPress={() => void findCandidates(it.id, queries[it.id])} />
                      </View>
                      {cands[it.id] === "loading" && <T variant="footnote" color={c.textSecondary}>מחפש…</T>}
                      {cands[it.id] === "none" && (
                        <T variant="footnote" color={c.textSecondary}>לא נמצא מוצר מאותו סוג. נסו מילה אחרת בחיפוש.</T>
                      )}
                    </View>
                  )}
                  {Array.isArray(cands[it.id]) && status[it.id] !== "substituted" &&
                    (cands[it.id] as Candidate[]).map((cd) => (
                      <Pressable key={cd.productCode} onPress={() => void approve(it.id, cd)} style={{ paddingHorizontal: space.xxxl, paddingVertical: space.s, flexDirection: "row", gap: space.s }}>
                        <T variant="subheadline" style={{ flex: 1 }} numberOfLines={2}>{cd.name}</T>
                        <T variant="subheadline" ltr color={c.tint}>{cd.price != null ? formatILS(cd.price) : ""} הוסף</T>
                      </Pressable>
                    ))}
                  {i < items.length - 1 && <Separator />}
                </View>
              ))}
            </Card>
            {(phase === "review" || phase === "done") && (
              <Card style={{ padding: space.m, gap: space.xs }}>
                <T variant="headline">הוספת מוצר לעגלה</T>
                <View style={{ flexDirection: "row", gap: space.s, alignItems: "center" }}>
                  <TextInput
                    value={extraQuery}
                    onChangeText={setExtraQuery}
                    onSubmitEditing={() => void searchExtra()}
                    placeholder={`חיפוש ב${chainNames[chainId]}`}
                    placeholderTextColor={c.textSecondary}
                    returnKeyType="search"
                    style={{ flex: 1, color: c.textPrimary, borderBottomWidth: 1, borderColor: c.separator, paddingVertical: 4, textAlign: "right" }}
                  />
                  <TextButton title="חיפוש" onPress={() => void searchExtra()} />
                </View>
                {extraHits === "loading" && <T variant="footnote" color={c.textSecondary}>מחפש…</T>}
                {extraHits === "none" && <T variant="footnote" color={c.textSecondary}>לא נמצא. נסו מילה אחרת.</T>}
                {Array.isArray(extraHits) &&
                  extraHits.map((cd) => (
                    <Pressable key={cd.productCode} onPress={() => void addExtra(cd)} style={{ paddingVertical: space.s, flexDirection: "row", gap: space.s }}>
                      <T variant="subheadline" style={{ flex: 1 }} numberOfLines={2}>{cd.name}</T>
                      <T variant="subheadline" ltr color={c.tint}>{cd.price != null ? formatILS(cd.price) : ""} הוסף</T>
                    </Pressable>
                  ))}
                {extras.map((e) => (
                  <View key={e.productCode} style={{ flexDirection: "row", alignItems: "center", gap: space.s, paddingTop: space.xs }}>
                    <T variant="subheadline" style={{ flex: 1 }} numberOfLines={2}>{e.name}</T>
                    <QtyStepper value={e.qty} onChange={(v) => void changeExtra(e.productCode, v)} />
                  </View>
                ))}
                {extras.length > 0 && (
                  <T variant="footnote" color={c.textSecondary}>מוצרים שנוספו כאן נכנסים רק לעגלה באתר, לא לסל של סלי.</T>
                )}
              </Card>
            )}
            {(phase === "review" || (phase === "done" && cart === null)) && (
              <PrimaryButton title={missingIds.length ? "המשך לבדיקת הסכום" : "בדיקת סכום העגלה"} onPress={() => void checkTotal()} />
            )}
            {phase === "done" && (
              <Card style={{ padding: space.l, gap: space.xs }}>
                <T variant="headline">העגלה מוכנה. סלי עצר לפני התשלום.</T>
                {siteAmount != null ? (
                  <>
                    <T variant="headline" color={gap != null && Math.abs(gap) <= tolerance ? c.savings : c.warning}>
                      נוסף לעגלה באתר {formatILS(siteAmount)} · צפי {formatILS(expected)} ·{" "}
                      {gap != null && Math.abs(gap) <= tolerance ? "תואם" : `פער ${formatILS(gap ?? 0)}`}
                    </T>
                    {cart?.subtotal != null && cart?.total != null && cart.total > cart.subtotal && (
                      <T variant="subheadline" color={c.textSecondary}>
                        לתשלום באתר כולל משלוח ושירות: {formatILS(cart.total)}
                      </T>
                    )}
                  </>
                ) : (
                  <T variant="subheadline" color={c.textSecondary}>לא הצלחנו לקרוא את סכום העגלה. בדקו אותו באתר.</T>
                )}
                <T variant="footnote" color={c.textSecondary}>
                  התשלום ובחירת מועד המשלוח נעשים באתר או באפליקציה של {chainNames[chainId]}.
                </T>
              </Card>
            )}
          </>
        )}
        {log.length > 0 && (
          <TextButton title="העתקת יומן (בלי פרטים אישיים)" onPress={() => void Clipboard.setStringAsync(log.join("\n"))} />
        )}
      </ScrollView>
      <View style={{ flex: 1, borderTopWidth: 1, borderColor: c.separator, paddingBottom: insets.bottom }}>
        <WebView
          key={webKey}
          ref={web}
          source={{ uri: fillStartUrl[chainId] }}
          // Every URL goes through onShouldStartLoadWithRequest below; nothing opens outside the app.
          originWhitelist={["*"]}
          geolocationEnabled={false}
          mediaCapturePermissionGrantType="deny"
          javaScriptEnabled
          domStorageEnabled
          sharedCookiesEnabled
          thirdPartyCookiesEnabled={false}
          setSupportMultipleWindows={false}
          injectedJavaScriptBeforeContentLoaded={onChainHost(nonceJs) + pageGuardScript() + "\n" + preloadFor(chainId)}
          onMessage={onMessage}
          onLoadStart={(e: { nativeEvent: { url: string } }) => {
            failPending("page-reloaded");
            const g = guard({ chainId, kind: "navigate", url: e.nativeEvent.url });
            if (!g.allowed) {
              // The navigation check can be skipped by Android (form posts, a busy app): stop here.
              web.current?.stopLoading();
              add(`עמוד נחסם (${g.reason}), חוזרים לאתר הרשת`);
              setWebKey((k) => k + 1);
            }
          }}
          onLoadEnd={(e: { nativeEvent: { url: string } }) => {
            if (!guard({ chainId, kind: "navigate", url: e.nativeEvent.url }).allowed) return;
            const js = adapterFor(chainId);
            // The page guard again (idempotent): the before-content copy is not always in the new page.
            if (js) web.current?.injectJavaScript(onChainHost(nonceJs + pageGuardScript() + "\n" + js));
          }}
          onShouldStartLoadWithRequest={(req: { url: string; isTopFrame?: boolean }) => {
            // Empty frames (about:blank) may load inside the page; nothing else that is not http(s),
            // and no other app is ever opened from here (market://, whatsapp://, sali://…).
            if (/^about:(blank|srcdoc)$/.test(req.url)) return req.isTopFrame === false;
            if (!req.url.startsWith("http")) return false;
            const g = guard({ chainId, kind: "navigate", url: req.url });
            if (!g.allowed && req.isTopFrame !== false) add(`ניווט נחסם (${g.reason})`);
            // Sub-frames (ads, payment widgets) may load; anything top-level must be on the chain's allowlist.
            // isTopFrame can be undefined on some Android versions: treat that as top-level.
            return g.allowed || req.isTopFrame === false;
          }}
        />
      </View>
    </View>
  );
}
