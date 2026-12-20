// The assistant (M6, BOT-1..11). Basket edits run at once with an undo card; cart fill and
// saving the site's cart only appear as a card the user confirms. The chat and what the
// assistant learns stay on the phone.
import React, { useCallback, useEffect, useRef, useState } from "react";
import { Keyboard, Platform, Pressable, ScrollView, TextInput, View } from "react-native";
import { Stack, router, useLocalSearchParams } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Send } from "lucide-react-native";
import { botContext, chainNames, scrubAddressText, scrubMessage, search, searchTypes, summarizeQuote, type BotMemory } from "@sali/core";
import { SUPPORTED_FILL_CHAINS } from "@sali/site-scripts";
import { useApp } from "@/state/AppState";
import { Card, T, TextButton } from "@/components/ui";
import { space, type, useColors, webNoOutline } from "@/theme";
import { BotUnavailable } from "@/bot/ai";
import { runTurn, unavailableText, type ApiMessage } from "@/bot/agent";
import { logProblem } from "@/diag/errorLog";
import { clearChat, loadChat, loadMemory, saveChat, saveMemory, type ChatCard, type ChatMessage } from "@/bot/memory";
import { KeyboardScreen } from "@/components/KeyboardScreen";

/** The only screens the assistant may link to (BOT: openScreen). */
const SCREENS: Record<string, string> = { basket: "לסל", add: "להוספת פריט", paste: "להדבקת רשימה", results: "להשוואה", settings: "להגדרות", address: "לכתובת המשלוח" };
/** Quantities from the model stay between min and 99. */
const clampQty = (v: unknown, min: number) => Math.min(99, Math.max(min, Math.round(Number(v)) || min));

const SUGGESTIONS: Record<string, string[]> = {
  basket: ["תוסיף חלב 3% וביצים L", "מה הכי יקר בסל?", "תשמור את העגלה מרמי לוי כסל"],
  results: ["מה הסל המיטבי שלי?", "למה הרשת הזו זולה יותר?", "תמלא לי את העגלה"],
};

export default function Chat() {
  const c = useColors();
  const insets = useSafeAreaInsets();
  // Only the two screens that link here; any other value (a crafted sali:// link) is ignored,
  // because the screen name goes into the assistant's context.
  const { from: fromParam } = useLocalSearchParams<{ from?: string }>();
  const from = fromParam === "results" ? "results" : "basket";
  const app = useApp();
  const appRef = useRef(app);
  appRef.current = app;
  const [chat, setChat] = useState<ChatMessage[]>([]);
  const [text, setText] = useState("");
  const [busy, setBusy] = useState(false);
  // While the keyboard is up the home-bar inset is under it; padding for it would lift the box.
  const [kb, setKb] = useState(false);
  const memory = useRef<BotMemory | null>(null);
  const undo = useRef(new Map<string, () => void>());
  const scroll = useRef<{ scrollToEnd: (o?: { animated?: boolean }) => void } | null>(null);

  // When the keyboard opens, the latest messages and the text box stay in view.
  useEffect(() => {
    const sub = Keyboard.addListener("keyboardDidShow", () => {
      setKb(true);
      setTimeout(() => scroll.current?.scrollToEnd({ animated: true }), 50);
    });
    const hide = Keyboard.addListener("keyboardDidHide", () => setKb(false));
    return () => {
      sub.remove();
      hide.remove();
    };
  }, []);
  useEffect(() => {
    void loadChat().then(setChat);
    void loadMemory().then((m) => (memory.current = m));
  }, []);
  const persist = useCallback((next: ChatMessage[]) => {
    setChat(next);
    void saveChat(next);
  }, []);

  /** Lets React apply a change before the next tool reads the basket or the comparison. */
  const settle = () => new Promise((r) => setTimeout(r, 60));

  async function runTool(name: string, input: any, cards: ChatCard[]): Promise<{ result: unknown; error?: boolean }> {
    const a = appRef.current;
    const find = (id: string) => a.basket.find((b) => b.id === id);
    const mkUndo = (fn: () => void) => {
      const id = Math.random().toString(36).slice(2);
      undo.current.set(id, fn);
      return id;
    };
    switch (name) {
      case "find_products": {
        const q = String(input.query ?? "").trim().slice(0, 60);
        const types = a.catalog ? searchTypes(a.catalog, q, 6) : [];
        const products = search(a.getSearchIndex(), q, 8);
        return {
          result: {
            types: types.map((t) => ({
              ref: `type:${t.type.sig}`,
              label: t.type.label,
              cheapest: Object.entries(t.type.minPrice).sort((x, y) => x[1] - y[1]).slice(0, 2).map(([ch, p]) => `${chainNames[ch] ?? ch} ${p}`),
            })),
            products: products.map((p) => ({
              ref: `product:${p.code}${p.codeChain ? `@${p.codeChain}` : ""}`,
              name: p.name,
              maker: p.maker,
              prices: Object.entries(p.prices).map(([ch, pr]) => `${chainNames[ch] ?? ch} ${pr}`),
            })),
          },
        };
      }
      case "add_item": {
        const ref = String(input.ref ?? "");
        const qty = clampQty(input.qty, 1);
        let id = "";
        let label = "";
        if (ref.startsWith("type:")) {
          const t = a.catalog?.types.get(ref.slice(5));
          if (!t) return { result: "סוג לא נמצא. חפש שוב ב-find_products.", error: true };
          id = a.addType(t, qty);
          label = `${t.label} (כל מותג)`;
        } else if (ref.startsWith("product:")) {
          const [code, codeChain] = ref.slice(8).split("@");
          // Only a product that exists in the price files: never a name the model made up.
          const hit = search(a.getSearchIndex(), code, 20).find((h) => h.code === code && (!codeChain || h.codeChain === codeChain)) ?? null;
          if (!hit) return { result: "המוצר לא נמצא בקבצי המחירים. חפש שוב ב-find_products.", error: true };
          const name = hit.name;
          id = a.addProduct({ code, codeChain: codeChain || undefined, name, maker: hit.maker ?? "" }, qty);
          label = name;
        } else return { result: "ref לא תקין", error: true };
        await settle();
        cards.push({ kind: "done", text: `נוסף: ${label} × ${qty}`, undoId: mkUndo(() => appRef.current.removeItem(id)) });
        return { result: { item_id: id } };
      }
      case "remove_item": {
        const it = find(String(input.item_id));
        if (!it) return { result: "פריט לא נמצא", error: true };
        a.removeItem(it.id);
        await settle();
        cards.push({ kind: "done", text: `הוסר: ${it.name}`, undoId: mkUndo(() => appRef.current.restoreItem(it)) });
        return { result: "ok" };
      }
      case "set_quantity": {
        const it = find(String(input.item_id));
        if (!it) return { result: "פריט לא נמצא", error: true };
        const qty = clampQty(input.qty, 0);
        a.setQty(it.id, qty);
        await settle();
        cards.push({ kind: "done", text: `${it.name}: כמות ${qty}`, undoId: mkUndo(() => appRef.current.restoreItem(it)) });
        return { result: "ok" };
      }
      case "set_mode": {
        const it = find(String(input.item_id));
        if (!it) return { result: "פריט לא נמצא", error: true };
        const mode = input.mode === "any" ? "any" : "exact";
        if (mode === "any" && !it.sig) return { result: "לפריט הזה אין סוג. הוסף אותו מחדש דרך type.", error: true };
        a.restoreItem({ ...it, mode });
        await settle();
        cards.push({ kind: "done", text: `${it.name}: ${mode === "any" ? "כל מותג" : "בדיוק זה"}`, undoId: mkUndo(() => appRef.current.restoreItem(it)) });
        return { result: "ok" };
      }
      case "set_delivery_day": {
        const days = Math.min(7, Math.max(0, Math.round(Number(input.days_from_today) || 0)));
        const before = a.settings.deliveryOffset ?? 1;
        a.setDeliveryOffset(days);
        await settle();
        cards.push({ kind: "done", text: `יום משלוח: בעוד ${days} ימים`, undoId: mkUndo(() => appRef.current.setDeliveryOffset(before)) });
        return { result: "ok" };
      }
      case "get_basket":
        return { result: a.basket.map((b) => ({ item_id: b.id, name: b.name, qty: b.qty, mode: b.mode })) };
      case "run_compare":
        await settle();
        return { result: summarizeQuote(appRef.current.quote) ?? "אין מחירים עדיין" };
      case "explain_store": {
        await settle();
        const s = appRef.current.quote?.stores.find((x) => x.chainId === input.chain_id);
        if (!s) return { result: "הרשת לא בהשוואה", error: true };
        return {
          result: {
            name: s.name,
            total: s.total,
            delivery: s.deliveryFee,
            lines: s.lines.map((l) => ({ name: l.name, qty: l.qty, amount: l.amount, promo: l.promoDesc ?? null, missing: l.missing })),
          },
        };
      }
      case "get_fresh_split": {
        await settle();
        const fs = appRef.current.freshSplit;
        if (!fs) return { result: "אין עדיין השוואה" };
        const names = new Map(appRef.current.basket.map((b) => [b.id, `${b.name} × ${b.qty}`]));
        const mine = appRef.current.myStore;
        return {
          result: {
            delivery: fs.delivery ? { chain: fs.delivery.name, total: fs.delivery.total, fee: fs.delivery.deliveryFee, below_min_by: fs.delivery.belowMinBy } : null,
            delivery_items: fs.deliveryItemIds.map((id) => ({ item_id: id, name: names.get(id) })),
            in_store_items: fs.inStoreItemIds.map((id) => ({ item_id: id, name: names.get(id) })),
            // The chain only: a branch name usually names the town (rule 5).
            my_store: mine ? chainNames[mine.chainId] : null,
            in_store_estimate_by_chain: fs.inStore.map((x) => ({ chain: x.name, estimate: x.subtotal, missing: x.missingCount })),
          },
        };
      }
      case "set_in_store": {
        const it = find(String(input.item_id));
        if (!it) return { result: "פריט לא נמצא", error: true };
        const next = input.reset ? undefined : Boolean(input.in_store);
        a.setInStore(it.id, next);
        await settle();
        cards.push({ kind: "done", text: `${it.name}: ${next === undefined ? "לפי סוג המוצר" : next ? "בסופר" : "במשלוח"}`, undoId: mkUndo(() => appRef.current.setInStore(it.id, it.inStore)) });
        return { result: "ok" };
      }
      case "remember": {
        // Read fresh: a fill may have saved approved substitutes since the chat opened.
        const m = await loadMemory();
        const note = scrubMessage(String(input.note ?? "")).slice(0, 120);
        if (note && !m.notes.includes(note)) m.notes = [...m.notes, note].slice(-30);
        memory.current = m;
        await saveMemory(m);
        cards.push({ kind: "done", text: `אזכור: ${note}` });
        return { result: "ok" };
      }
      case "forget": {
        const m = await loadMemory();
        const i = Number(input.index);
        const gone = m.notes[i];
        m.notes = m.notes.filter((_, k) => k !== i);
        memory.current = m;
        await saveMemory(m);
        if (gone) cards.push({ kind: "done", text: `נמחק מהזיכרון: ${gone}` });
        return { result: gone ? "ok" : "לא נמצא" };
      }
      case "propose_cart_fill":
      case "propose_save_cart": {
        const chainId = String(input.chain_id ?? "");
        if (Platform.OS !== "android") return { result: "מילוי ושמירת עגלה זמינים רק באנדרואיד כרגע.", error: true };
        if (!SUPPORTED_FILL_CHAINS.includes(chainId)) return { result: `אפשר רק ב: ${SUPPORTED_FILL_CHAINS.map((x) => chainNames[x]).join(", ")}`, error: true };
        const fill = name === "propose_cart_fill";
        cards.push({
          kind: "confirm",
          text: fill ? `למלא את העגלה ב${chainNames[chainId]}? סלי עוצר לפני התשלום.` : `לשמור את העגלה שבאתר ${chainNames[chainId]} כסל של סלי? פריטים שלא בעגלה יקבלו כמות 0.`,
          action: { type: fill ? "fill" : "save-cart", chainId },
        });
        return { result: "הוצג כרטיס לאישור המשתמש" };
      }
      case "open_screen": {
        const screen = String(input.screen ?? "");
        const label = SCREENS[screen];
        if (!label) return { result: `מסך לא מוכר. אפשר: ${Object.keys(SCREENS).join(", ")}`, error: true };
        cards.push({ kind: "link", text: label, action: { type: "screen", screen } });
        return { result: "ok" };
      }
    }
    return { result: "כלי לא מוכר", error: true };
  }

  async function send(raw?: string) {
    const msg = (raw ?? text).trim();
    if (!msg || busy) return;
    setText("");
    const userMsg: ChatMessage = { role: "user", text: msg, at: Date.now() };
    const base = [...chat, userMsg];
    persist(base);
    setBusy(true);
    const cards: ChatCard[] = [];
    let answer: string;
    let failed = false;
    try {
      const clean = (t: string) => scrubAddressText(scrubMessage(t), appRef.current.address);
      // Earlier turns, without error answers and the questions they answered; short.
      const ok: ChatMessage[] = [];
      for (let i = 0; i < chat.length; i++) {
        const m = chat[i];
        if (m.error) continue;
        if (m.role === "user" && chat[i + 1]?.error) continue;
        ok.push(m);
      }
      const history: ApiMessage[] = ok.slice(-8).map((m) => ({ role: m.role, content: clean(m.text).slice(0, 800) || "…" }));
      memory.current = await loadMemory();
      answer = await runTurn(
        history,
        clean(msg),
        () =>
          botContext({
            basket: appRef.current.basket,
            quote: appRef.current.quote,
            memory: memory.current ?? { notes: [], approvedSubs: {} },
            deliveryDay: appRef.current.deliveryDay,
            screen: from,
          }),
        (name, input) => runTool(name, input, cards),
      );
    } catch (e) {
      if (!(e instanceof BotUnavailable && (e.message === "no-code" || e.message === "cap")))
        logProblem("עוזר", e instanceof BotUnavailable ? `${e.message} ${e.detail}` : e);
      answer = e instanceof BotUnavailable ? unavailableText(e.message, e.detail) : unavailableText("network");
      failed = true;
    }
    persist([...base, { role: "assistant", text: answer || "בוצע.", cards, at: Date.now(), ...(failed ? { error: true } : {}) }]);
    setBusy(false);
    setTimeout(() => scroll.current?.scrollToEnd({ animated: true }), 50);
  }

  function updateCard(mi: number, ci: number, patch: Partial<ChatCard>) {
    const next = chat.map((m, i) => (i !== mi ? m : { ...m, cards: (m.cards ?? []).map((cd, k) => (k === ci ? { ...cd, ...patch } : cd)) }));
    persist(next);
  }

  function onCard(mi: number, ci: number, cd: ChatCard, accept: boolean) {
    if (cd.kind === "done" && cd.undoId) {
      const fn = undo.current.get(cd.undoId);
      if (fn) fn();
      undo.current.delete(cd.undoId);
      updateCard(mi, ci, { undone: true });
      return;
    }
    if (cd.kind === "confirm" && cd.action && "chainId" in cd.action) {
      updateCard(mi, ci, { confirmed: accept });
      if (!accept) return;
      router.push(cd.action.type === "fill" ? `/fill?chain=${cd.action.chainId}` : `/fill?chain=${cd.action.chainId}&save=1`);
      return;
    }
    if (cd.kind === "link" && cd.action && "screen" in cd.action) {
      const s = cd.action.screen;
      if (!SCREENS[s]) return; // a saved card from an older version, or anything unexpected
      router.push(s === "basket" ? "/" : `/${s}`);
    }
  }

  const suggestions = SUGGESTIONS[from === "results" ? "results" : "basket"];
  return (
    <KeyboardScreen>
      <Stack.Screen
        options={{
          title: "העוזר של סלי",
          headerRight: () => (
            <TextButton
              title="ניקוי"
              color={busy ? c.textSecondary : undefined}
              onPress={() => {
                if (busy) return;
                void clearChat();
                setChat([]);
              }}
            />
          ),
        }}
      />
      <ScrollView ref={scroll as never} contentContainerStyle={{ padding: space.l, gap: space.s }} onContentSizeChange={() => scroll.current?.scrollToEnd({ animated: false })}>
        {chat.length === 0 && (
          <T variant="subheadline" color={c.textSecondary}>
            אפשר לבקש ממני להוסיף או להסיר מוצרים, לשנות כמויות, להשוות, להסביר תוצאה, למלא עגלה, או לשמור את העגלה מהאתר כסל. אני זוכר העדפות שתגיד לי, רק בטלפון הזה.
          </T>
        )}
        {chat.map((m, mi) => (
          <View key={mi} style={{ alignItems: m.role === "user" ? "flex-start" : "flex-end", gap: space.xs }}>
            <View style={{ maxWidth: "88%", padding: space.m, borderRadius: 16, backgroundColor: m.role === "user" ? c.tint : c.bgSurface }}>
              <T color={m.role === "user" ? "#fff" : c.textPrimary}>{m.text}</T>
            </View>
            {(m.cards ?? []).map((cd, ci) => (
              <Card key={ci} style={{ padding: space.m, gap: space.xs, maxWidth: "88%" }}>
                <T variant="subheadline" style={{ textDecorationLine: cd.undone ? "line-through" : "none" }}>
                  {cd.kind === "done" ? "בוצע · " : ""}
                  {cd.text}
                </T>
                {cd.kind === "done" && cd.undoId && !cd.undone && undo.current.has(cd.undoId) && (
                  <TextButton title="ביטול" onPress={() => onCard(mi, ci, cd, false)} />
                )}
                {cd.kind === "confirm" && cd.confirmed === undefined && (
                  <View style={{ flexDirection: "row", gap: space.l }}>
                    <TextButton title="אישור" onPress={() => onCard(mi, ci, cd, true)} />
                    <TextButton title="ביטול" color={c.textSecondary} onPress={() => onCard(mi, ci, cd, false)} />
                  </View>
                )}
                {cd.kind === "confirm" && cd.confirmed !== undefined && (
                  <T variant="footnote" color={c.textSecondary}>{cd.confirmed ? "אושר" : "בוטל"}</T>
                )}
                {cd.kind === "link" && <TextButton title="מעבר" onPress={() => onCard(mi, ci, cd, true)} />}
              </Card>
            ))}
          </View>
        ))}
        {busy && <T variant="footnote" color={c.textSecondary}>חושב…</T>}
      </ScrollView>
      {!busy && chat.length < 2 && (
        <ScrollView horizontal contentContainerStyle={{ paddingHorizontal: space.l, gap: space.s }} style={{ flexGrow: 0 }}>
          {suggestions.map((s) => (
            <Pressable key={s} onPress={() => void send(s)} style={{ paddingHorizontal: space.m, paddingVertical: space.s, borderRadius: 16, backgroundColor: c.bgSurface }}>
              <T variant="subheadline" color={c.tint}>{s}</T>
            </Pressable>
          ))}
        </ScrollView>
      )}
      <View style={{ flexDirection: "row", alignItems: "center", gap: space.s, padding: space.m, paddingBottom: space.m + (kb ? 0 : insets.bottom) }}>
        <TextInput
          value={text}
          onChangeText={setText}
          onSubmitEditing={() => void send()}
          placeholder="מה לעשות?"
          testID="chat-input"
          placeholderTextColor={c.textSecondary}
          multiline
          style={[type.body, { flex: 1, maxHeight: 120, color: c.textPrimary, backgroundColor: c.bgSurface, borderRadius: 18, paddingHorizontal: space.m, paddingVertical: space.s, textAlign: "right", writingDirection: "rtl" }, webNoOutline]}
        />
        <Pressable accessibilityLabel="שליחה" onPress={() => void send()} disabled={busy || !text.trim()} style={{ opacity: busy || !text.trim() ? 0.4 : 1, padding: space.s }}>
          <Send size={22} color={c.tint} />
        </Pressable>
      </View>
    </KeyboardScreen>
  );
}

export { ErrorBoundary } from "@/components/ScreenError";
