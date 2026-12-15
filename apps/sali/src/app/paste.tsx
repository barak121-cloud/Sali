// Paste a whole shopping list. Clear lines are added right away (no brand preference);
// for unclear lines the bot asks one short question with 2-4 options or the full list;
// lines that match something already in the basket ask whether anything changed.
import React, { useMemo, useState } from "react";
import { ActivityIndicator, KeyboardAvoidingView, Platform, Pressable, ScrollView, TextInput, View } from "react-native";
import { router } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Bot } from "lucide-react-native";
import {
  botPayload, candidatesFor, formatILS, fromBot, localResolve, parseList,
  type BasketItem, type CatalogType, type LineCandidates, type Resolution,
} from "@sali/core";
import { useApp } from "@/state/AppState";
import { BotUnavailable, resolveWithBot } from "@/bot/ai";
import { Card, PrimaryButton, T, TextButton } from "@/components/ui";
import { radius, space, type, useColors, webNoOutline } from "@/theme";

interface Question {
  key: string;
  cand: LineCandidates;
  kind: "choose" | "existing";
  question: string;
  options: CatalogType[];
  qty: number;
}

type Phase = "input" | "working" | "chat" | "done";

export default function PasteScreen() {
  const c = useColors();
  const insets = useSafeAreaInsets();
  const { catalog, basket, addType, setQty, removeItem, restoreItem, address } = useApp();
  const [text, setText] = useState("");
  const [phase, setPhase] = useState<Phase>("input");
  const [botNote, setBotNote] = useState<string | null>(null);
  const [queue, setQueue] = useState<Question[]>([]);
  const [answered, setAnswered] = useState<{ q: string; a: string; question: Question; undo: () => void }[]>([]);
  const [addedIds, setAddedIds] = useState<string[]>([]);
  const [autoAdded, setAutoAdded] = useState<{ id: string; label: string; removed?: BasketItem }[]>([]);
  const [notFound, setNotFound] = useState<string[]>([]);
  const [showAll, setShowAll] = useState(false);
  const lines = useMemo(() => parseList(text), [text]);

  async function build() {
    if (!catalog || !lines.length) return;
    setPhase("working");
    const cands = candidatesFor(catalog, lines, basket);
    let res: Resolution[];
    try {
      res = fromBot(cands, await resolveWithBot(botPayload(cands, basket, address)));
      setBotNote(null);
    } catch (e) {
      res = cands.map(localResolve);
      const why = e instanceof BotUnavailable ? e.message : "error";
      setBotNote(
        why === "no-code" ? "הבוט לא מחובר (אין קוד חיבור בהגדרות), אז שאלתי לפי כללים פשוטים."
        : why === "bad-code" ? "קוד החיבור לא תואם לשרת, אז שאלתי לפי כללים פשוטים."
        : why === "no-key" ? "המפתח של הבוט לא מוגדר בשרת, אז שאלתי לפי כללים פשוטים."
        : "הבוט לא ענה, אז שאלתי לפי כללים פשוטים.",
      );
    }
    const qs: Question[] = [];
    const added: string[] = [];
    const auto: { id: string; label: string }[] = [];
    const missing: string[] = [];
    for (const r of res) {
      const cand = cands[r.i];
      if (cand.existing) {
        const t = r.action === "pick" ? catalog.types.get(r.typeSig) : undefined;
        qs.push({
          key: `e${r.i}`, cand, kind: "existing", qty: r.qty,
          question: `כבר יש בסל: ${cand.existing.name} (${cand.existing.qty}). אין שינוי?`,
          options: t ? [t] : r.action === "ask" ? r.options.map((s) => catalog.types.get(s)!).filter(Boolean) : cand.types.slice(0, 3),
        });
        continue;
      }
      if (r.action === "pick") {
        const t = catalog.types.get(r.typeSig);
        if (t) {
          const id = addType(t, r.qty);
          added.push(id);
          auto.push({ id, label: `${t.label}${r.qty !== 1 ? ` ×${r.qty}` : ""}` });
        }
      } else if (r.action === "ask") {
        qs.push({ key: `a${r.i}`, cand, kind: "choose", qty: r.qty, question: r.question, options: r.options.map((s) => catalog.types.get(s)!).filter(Boolean) });
      } else missing.push(cand.line.raw);
    }
    setAddedIds(added);
    setAutoAdded(auto);
    setNotFound(missing);
    setQueue(qs);
    setPhase(qs.length ? "chat" : "done");
  }

  const current = queue[0];
  /** Every answer returns how to undo it, so "back" can step through the questions again. */
  function answer(label: string, act: () => () => void) {
    const undo = act();
    const question = current;
    setAnswered((a) => [...a, { q: question.question, a: label, question, undo }]);
    setShowAll(false);
    setQueue((q) => {
      const next = q.slice(1);
      if (!next.length) setPhase("done");
      return next;
    });
  }
  function back() {
    const last = answered[answered.length - 1];
    if (!last) return;
    last.undo();
    setAnswered((a) => a.slice(0, -1));
    setQueue((q) => [last.question, ...q]);
    setShowAll(false);
    setPhase("chat");
  }
  /** Adds a type and returns how to take exactly that addition back. */
  function addTypeUndoable(t: CatalogType, qty: number): () => void {
    const before = basket.find((b) => b.mode === "any" && b.sig === t.sig);
    const id = addType(t, qty);
    setAddedIds((ids) => [...ids, id]);
    return () => {
      if (before) restoreItem(before);
      else removeItem(id);
      setAddedIds((ids) => ids.filter((x) => x !== id));
    };
  }
  const pickType = (t: CatalogType) =>
    answer(t.label, () => {
      const replaced = current.kind === "existing" ? current.cand.existing! : null;
      if (replaced) removeItem(replaced.id); // replace what was there
      const undoAdd = addTypeUndoable(t, current.qty);
      return () => {
        undoAdd();
        if (replaced) restoreItem(replaced);
      };
    });

  const bubble = (who: "bot" | "me", body: React.ReactNode, key?: string | number) => (
    <View key={key} style={{ alignSelf: who === "bot" ? "flex-start" : "flex-end", maxWidth: "85%" }}>
      <View
        style={{
          backgroundColor: who === "bot" ? c.bgSurface : c.tint,
          borderRadius: radius.card, paddingHorizontal: space.m, paddingVertical: space.s,
        }}
      >
        {typeof body === "string" ? <T color={who === "bot" ? c.textPrimary : "#fff"}>{body}</T> : body}
      </View>
    </View>
  );

  const chip = (label: string, onPress: () => void, primary = false, key?: string) => (
    <Pressable
      key={key ?? label}
      onPress={onPress}
      style={({ pressed }) => ({
        paddingHorizontal: space.m, minHeight: 36, borderRadius: 18, justifyContent: "center",
        backgroundColor: primary ? c.tint : c.bgSurface, borderWidth: primary ? 0 : 1, borderColor: c.separator, opacity: pressed ? 0.7 : 1,
      })}
    >
      <T variant="subheadline" color={primary ? "#fff" : c.textPrimary}>{label}</T>
    </Pressable>
  );

  if (phase === "input") {
    return (
      <KeyboardAvoidingView behavior={Platform.OS === "ios" ? "padding" : undefined} style={{ flex: 1 }}>
        <View style={{ flex: 1, padding: space.l, gap: space.m, paddingBottom: space.l + insets.bottom }}>
          <T variant="subheadline" color={c.textSecondary}>
            מדביקים את הרשימה כמו שהיא: שורה לכל מוצר, אפשר עם כמות ("2 חלב"). מה שברור נכנס לסל, ועל מה שלא ברור הבוט ישאל.
          </T>
          <TextInput
            multiline
            autoFocus
            value={text}
            onChangeText={setText}
            placeholder={"חלב\n2 קוטג\nביצים L\nלחם אחיד\nעגבניות"}
            placeholderTextColor={c.textSecondary}
            textAlignVertical="top"
            style={[type.body, { flex: 1, backgroundColor: c.bgSurface, borderRadius: radius.inner, padding: space.m, color: c.textPrimary, textAlign: "right", writingDirection: "rtl" }, webNoOutline]}
          />
          <PrimaryButton
            title={!catalog ? "המוצרים עוד נטענים…" : lines.length ? `בניית הרשימה (${lines.length} שורות)` : "בניית הרשימה"}
            disabled={!catalog || !lines.length}
            onPress={() => void build()}
          />
        </View>
      </KeyboardAvoidingView>
    );
  }

  return (
    <View style={{ flex: 1 }}>
      <ScrollView contentContainerStyle={{ padding: space.l, gap: space.s, paddingBottom: space.xxl + insets.bottom }}>
        {phase === "working" ? (
          <View style={{ flexDirection: "row", gap: space.s, alignItems: "center" }}>
            <ActivityIndicator />
            <T color={c.textSecondary}>הבוט עובר על הרשימה…</T>
          </View>
        ) : (
          <>
            <View style={{ flexDirection: "row", alignItems: "center", gap: space.s }}>
              <Bot size={18} color={c.tint} />
              <T variant="footnote" color={c.textSecondary}>{botNote ?? "הבוט של סלי"}</T>
            </View>
            {bubble(
              "bot",
              `עברתי על ${lines.length} שורות. ${autoAdded.length ? `הוספתי ${autoAdded.length} מוצרים ברורים, בלי העדפת מותג.` : ""}${
                queue.length || answered.length ? ` יש לי ${queue.length + answered.length} שאלות.` : ""
              }${notFound.length ? ` לא מצאתי ${notFound.length}.` : ""}`,
              "summary",
            )}
            {autoAdded.length > 0 &&
              bubble(
                "bot",
                <View style={{ gap: 4 }}>
                  <T variant="subheadline">נוספו:</T>
                  {autoAdded.map((x) => (
                    <View key={x.id} style={{ flexDirection: "row", alignItems: "center", gap: space.s }}>
                      <T variant="subheadline" style={{ flex: 1, textDecorationLine: x.removed ? "line-through" : "none" }} color={x.removed ? c.textSecondary : c.textPrimary}>
                        {x.label}
                      </T>
                      {x.removed ? (
                        <TextButton
                          title="החזרה"
                          onPress={() => {
                            restoreItem(x.removed!);
                            setAutoAdded((l) => l.map((y) => (y.id === x.id ? { ...y, removed: undefined } : y)));
                          }}
                        />
                      ) : (
                        <TextButton
                          title="הסרה"
                          color={c.critical}
                          onPress={() => {
                            const item = basket.find((b) => b.id === x.id);
                            if (!item) return;
                            removeItem(x.id);
                            setAutoAdded((l) => l.map((y) => (y.id === x.id ? { ...y, removed: item } : y)));
                          }}
                        />
                      )}
                    </View>
                  ))}
                </View>,
                "auto",
              )}
            {answered.map((x, k) => (
              <React.Fragment key={k}>
                {bubble("bot", x.q)}
                {bubble("me", x.a)}
              </React.Fragment>
            ))}
            {phase === "chat" && current && (
              <>
                {bubble("bot", current.question, "q")}
                <View style={{ flexDirection: "row", flexWrap: "wrap", gap: space.s }}>
                  {current.kind === "existing" ? (
                    <>
                      {chip("אין שינוי", () => answer("אין שינוי", () => () => {}), true)}
                      {current.qty !== current.cand.existing!.qty &&
                        chip(`לעדכן כמות ל-${current.qty}`, () =>
                          answer(`כמות ${current.qty}`, () => {
                            const prev = current.cand.existing!;
                            setQty(prev.id, current.qty);
                            return () => restoreItem(prev);
                          }),
                        )}
                      {chip("בחירה אחרת", () => setShowAll((v) => !v))}
                    </>
                  ) : (
                    <>
                      {current.options.map((t, k) => chip(t.label, () => pickType(t), k === 0, t.sig))}
                      {chip("הרשימה המלאה", () => setShowAll((v) => !v))}
                      {chip("לדלג", () => answer("דילגתי", () => () => {}))}
                    </>
                  )}
                </View>
                {showAll && (
                  <Card>
                    {[...current.cand.types].sort((a, b) => a.label.localeCompare(b.label, "he")).map((t) => (
                      <Pressable key={t.sig} onPress={() => pickType(t)} style={{ padding: space.m, borderBottomWidth: 1, borderColor: c.separator }}>
                        <T>{t.label}</T>
                        <T variant="footnote" color={c.textSecondary}>
                          ללא העדפת מותג · מ-{formatILS(Math.min(...Object.values(t.minPrice)))} · {t.products.length} מוצרים
                        </T>
                      </Pressable>
                    ))}
                    <TextButton title="חיפוש ידני של מותג מסוים" onPress={() => router.push("/add")} />
                  </Card>
                )}
              </>
            )}
            {answered.length > 0 && (
              <View style={{ flexDirection: "row" }}>{chip("↩ חזרה לשאלה הקודמת", back, false, "back")}</View>
            )}
            {phase === "done" && (
              <>
                {notFound.length > 0 && bubble("bot", `לא מצאתי: ${notFound.join(", ")}. אפשר לחפש אותם ידנית.`, "nf")}
                {bubble("bot", "סיימנו. הרשימה בסל.", "end")}
                <View style={{ gap: space.s, marginTop: space.m }}>
                  <PrimaryButton title="לסל" onPress={() => router.dismissTo("/")} />
                  {addedIds.length > 0 && (
                    <TextButton
                      title="ביטול כל מה שנוסף עכשיו"
                      color={c.critical}
                      onPress={() => {
                        addedIds.forEach((id) => removeItem(id));
                        setAddedIds([]);
                        router.dismissTo("/");
                      }}
                    />
                  )}
                </View>
              </>
            )}
          </>
        )}
      </ScrollView>
    </View>
  );
}

export { ErrorBoundary } from "@/components/ScreenError";
