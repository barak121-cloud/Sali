import { useSafeAreaInsets } from "react-native-safe-area-context";
import React, { useEffect, useRef, useState } from "react";
import { Platform, ScrollView, Switch, TextInput, View } from "react-native";
import { router } from "expo-router";
import Constants from "expo-constants";
import { chainNames, config, formatAddress, formatAge, hoursOld } from "@sali/core";
import { useApp } from "@/state/AppState";
import { checkAndApplyUpdate, updatesInfo } from "@/updates";
import { getCellularChoice, setCellularChoice, type CellularChoice } from "@/net/dataPolicy";
import { clearLog, formatLog, onLogChange, readLog, type DiagEntry } from "@/diag/errorLog";
import * as Clipboard from "expo-clipboard";
import { Banner, Card, SectionTitle, Separator, T, TextButton } from "@/components/ui";
import { space, type, useColors, webNoOutline } from "@/theme";
import { KeyboardScreen } from "@/components/KeyboardScreen";

function MoneyField({ label, value, onCommit }: { label: string; value: number; onCommit: (n: number) => void }) {
  const c = useColors();
  const [text, setText] = useState(String(value));
  return (
    <View style={{ flexDirection: "row", alignItems: "center", minHeight: 44, paddingHorizontal: space.l, gap: space.m }}>
      <T style={{ flex: 1 }}>{label}</T>
      <TextInput
        value={text}
        onChangeText={setText}
        onEndEditing={() => {
          const n = Number(text.replace(",", "."));
          if (Number.isFinite(n) && n >= 0) onCommit(Math.round(n * 100) / 100);
          else setText(String(value));
        }}
        onBlur={() => {
          const n = Number(text.replace(",", "."));
          if (Number.isFinite(n) && n >= 0) onCommit(Math.round(n * 100) / 100);
        }}
        keyboardType="decimal-pad"
        style={[type.body, { color: c.tint, width: 90, textAlign: "left", writingDirection: "ltr" }, webNoOutline]}
      />
      <T color={c.textSecondary}>₪</T>
    </View>
  );
}

export default function SettingsScreen() {
  const c = useColors();
  const insets = useSafeAreaInsets();
  const { settings, setTerms, setClub, feedIndex, feedStatus, feedError, refreshFeeds, collectNow, stopCollect, collecting, collectLog, uploadCode, setUploadCode, address } = useApp();
  const [cellular, setCellular] = useState<CellularChoice>("ask");
  useEffect(() => {
    void getCellularChoice().then(setCellular);
  }, []);
  const [diag, setDiag] = useState<DiagEntry[]>([]);
  const [diagCopied, setDiagCopied] = useState(false);
  useEffect(() => {
    const load = () => void readLog().then(setDiag);
    load();
    return onLogChange(load);
  }, []);
  const [codeDraft, setCodeDraft] = useState<string | null>(null);
  // The typed code is saved when the field loses focus, and also when leaving the screen with
  // the keyboard still open (back closes the keyboard without a blur on Android).
  const codeDraftRef = useRef<string | null>(null);
  const saveCodeDraft = () => {
    if (codeDraftRef.current !== null) setUploadCode(codeDraftRef.current);
    codeDraftRef.current = null;
    setCodeDraft(null);
  };
  useEffect(
    () => () => {
      if (codeDraftRef.current !== null) setUploadCode(codeDraftRef.current);
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );
  const [updateMsg, setUpdateMsg] = useState<string>();

  return (
    <KeyboardScreen>
    <ScrollView contentContainerStyle={{ paddingBottom: 60 + insets.bottom }} keyboardShouldPersistTaps="handled">
      <SectionTitle>כתובת למשלוח</SectionTitle>
      <Card style={{ marginHorizontal: space.l, padding: space.l, gap: space.xs }}>
        <T>{address ? formatAddress(address, true) : "לא הוגדרה"}</T>
        {address && (
          <T variant="footnote" color={address.confirmedAt ? c.textSecondary : c.warning}>
            {address.confirmedAt ? "נבדקה במפה" : "לא נבדקה במפה"}
            {address.source === "gps" ? " · מולאה לפי המיקום" : ""}
          </T>
        )}
        <View style={{ flexDirection: "row", gap: space.l }}>
          <TextButton title={address ? "שינוי" : "הגדרה"} onPress={() => router.push("/address")} />
          {address && <TextButton title="אילו רשתות מגיעות" onPress={() => router.push("/coverage")} />}
        </View>
      </Card>

      <SectionTitle>תנאי משלוח (בדקו מול האתר ועדכנו)</SectionTitle>
      {Object.keys(settings.terms).map((chainId) => {
        const t = settings.terms[chainId];
        return (
          <View key={chainId} style={{ marginHorizontal: space.l, marginBottom: space.m }}>
            <T variant="headline" style={{ marginBottom: space.xs }}>
              {chainNames[chainId] ?? chainId}
            </T>
            <Card>
              <MoneyField label="דמי משלוח" value={t.deliveryFee} onCommit={(n) => setTerms(chainId, { ...t, deliveryFee: n })} />
              <Separator />
              <MoneyField label="מינימום הזמנה" value={t.minOrder} onCommit={(n) => setTerms(chainId, { ...t, minOrder: n })} />
              <Separator />
              <View style={{ flexDirection: "row", alignItems: "center", minHeight: 44, paddingHorizontal: space.l, gap: space.m }}>
                <T style={{ flex: 1 }}>חבר מועדון (מבצעי מועדון נספרים)</T>
                <Switch value={!!settings.clubs?.[chainId]} onValueChange={(v) => setClub(chainId, v)} />
              </View>
            </Card>
          </View>
        );
      })}

      <SectionTitle>מחירים</SectionTitle>
      <Card style={{ marginHorizontal: space.l }}>
        {(feedIndex?.stores ?? []).map((s, i) => {
          const stale = (hoursOld(s.updatedAt) ?? 99) > config.staleHours;
          return (
            <View key={s.chainId}>
              <View style={{ minHeight: 56, paddingHorizontal: space.l, paddingVertical: space.s, justifyContent: "center" }}>
                <T>{s.chain}</T>
                <T variant="subheadline" color={stale ? c.warning : c.textSecondary}>
                  {s.updatedAt ? `עודכן ${formatAge(s.updatedAt)} · ${s.items?.toLocaleString("he-IL")} מוצרים` : "עוד לא זמין"}
                </T>
              </View>
              {i < (feedIndex?.stores.length ?? 0) - 1 && <Separator />}
            </View>
          );
        })}
        {!feedIndex && (
          <T variant="subheadline" color={c.textSecondary} style={{ padding: space.l }}>
            עוד לא נטען
          </T>
        )}
      </Card>
      <View style={{ marginHorizontal: space.l, marginTop: space.s, gap: space.s }}>
        {feedStatus === "error" && <Banner tone="critical">לא הצלחנו לטעון: {feedError}</Banner>}
        <TextButton title={feedStatus === "loading" ? "טוען…" : "רענון מחירים"} onPress={() => void refreshFeeds(true)} />
      </View>

      {Platform.OS === "android" && (
        <>
          <SectionTitle>הורדות בגלישה סלולרית</SectionTitle>
          <Card style={{ marginHorizontal: space.l, padding: space.l, gap: space.s }}>
            <T variant="subheadline" color={c.textSecondary}>
              עדכון מחירים ועדכוני אפליקציה אוטומטיים, כשאין Wi‑Fi:
            </T>
            <View style={{ flexDirection: "row", gap: space.l, flexWrap: "wrap" }}>
              {(
                [
                  ["no", "רק ב‑Wi‑Fi"],
                  ["yes", "גם בסלולר"],
                  ["ask", "לשאול אותי"],
                ] as const
              ).map(([v, label]) => (
                <TextButton
                  key={v}
                  title={cellular === v ? `✓ ${label}` : label}
                  color={cellular === v ? c.tint : c.textSecondary}
                  onPress={() => {
                    setCellular(v);
                    void setCellularChoice(v);
                  }}
                />
              ))}
            </View>
          </Card>
        </>
      )}

      <SectionTitle>ויקטורי, קרפור וחצי חינם</SectionTitle>
      <View style={{ marginHorizontal: space.l, gap: space.s }}>
        <T variant="subheadline" color={c.textSecondary}>
          הרשתות האלה חוסמות הורדה מחוץ לישראל. {Platform.OS === "android"
            ? "הטלפון הזה מוריד את המחירים שלהן מהבית, ועם קוד החיבור הוא משתף אותם גם לאייפון."
            : "המחירים שלהן מגיעים מאפליקציית האנדרואיד, אחרי שהיא אוספת אותם."}
        </T>
        {Platform.OS === "android" && (
          <>
            <Card>
              <View style={{ flexDirection: "row", alignItems: "center", minHeight: 44, paddingHorizontal: space.l, gap: space.m }}>
                <T style={{ flex: 1 }}>קוד חיבור (מחירים ובוט)</T>
                <TextInput
                  value={codeDraft ?? uploadCode}
                  onChangeText={(v) => {
                    setCodeDraft(v);
                    codeDraftRef.current = v;
                  }}
                  onEndEditing={saveCodeDraft}
                  onBlur={saveCodeDraft}
                  secureTextEntry
                  autoCapitalize="none"
                  autoCorrect={false}
                  placeholder="לא הוגדר"
                  testID="settings-code"
                  placeholderTextColor={c.textSecondary}
                  style={[type.body, { color: c.tint, width: 150, textAlign: "left", writingDirection: "ltr" }, webNoOutline]}
                />
              </View>
            </Card>
            <T variant="footnote" color={c.textSecondary}>
              נאסף לבד בפתיחת האפליקציה, כשהמחירים בני יותר מ-{config.autoCollectHours} שעות. אפשר לעבור למסכים אחרים בזמן האיסוף.
            </T>
            {collecting ? (
              <View style={{ flexDirection: "row", alignItems: "center", gap: space.l }}>
                <T style={{ flex: 1 }} color={c.textSecondary}>
                  אוסף… (יכול לקחת כמה דקות)
                </T>
                <TextButton title="עצירה" color={c.critical} onPress={stopCollect} />
              </View>
            ) : (
              <TextButton title="איסוף מחירים עכשיו" onPress={() => void collectNow()} />
            )}
            {collectLog.map((l, i) => (
              <T key={i} variant="footnote" color={c.textSecondary}>
                {l}
              </T>
            ))}
          </>
        )}
      </View>

      <SectionTitle>יומן תקלות</SectionTitle>
      <Card style={{ marginHorizontal: space.l, padding: space.l, gap: space.s }}>
        <T variant="subheadline" color={c.textSecondary}>
          {diag.length
            ? `${diag.length} רישומים ב-14 הימים האחרונים. האחרון: ${diag[diag.length - 1].where} · ${diag[diag.length - 1].msg.slice(0, 80)}`
            : "אין תקלות רשומות."}{" "}
          היומן נשמר רק בטלפון, בלי פרטים אישיים.
        </T>
        {diag.length > 0 && (
          <View style={{ flexDirection: "row", gap: space.l }}>
            <TextButton
              title={diagCopied ? "הועתק" : "העתקת היומן"}
              onPress={() =>
                void Clipboard.setStringAsync(formatLog(diag)).then(() => {
                  setDiagCopied(true);
                  setTimeout(() => setDiagCopied(false), 2000);
                })
              }
            />
            <TextButton title="ניקוי" color={c.textSecondary} onPress={() => void clearLog()} />
          </View>
        )}
      </Card>

      <SectionTitle>פרטיות</SectionTitle>
      <T variant="subheadline" color={c.textSecondary} style={{ marginHorizontal: space.l }}>
        הסל, הכתובת וההגדרות נשמרים רק בטלפון הזה. קוד החיבור שמור במאגר המוצפן של הטלפון. הכתובת יוצאת מהטלפון רק כשמבקשים: "המיקום שלי" (שירות המיקום של הטלפון) ו"בדיקה במפה" (וייז או גוגל מפות). לעוזר נשלחים רק שמות מוצרים, כמויות וההשוואה.
      </T>

      {Platform.OS === "android" && __DEV__ && (
        <>
          <SectionTitle>בדיקות</SectionTitle>
          <View style={{ marginHorizontal: space.l }}>
            <TextButton title="בדיקת סוכן באתר רשת" onPress={() => router.push("/agent")} />
          </View>
        </>
      )}
      <SectionTitle>גרסה</SectionTitle>
      <View style={{ marginHorizontal: space.l }}>
        <T variant="subheadline" color={c.textSecondary}>
          סלי {Constants.expoConfig?.version ?? ""} · {updatesInfo()}
        </T>
        <TextButton
          title={updateMsg ?? "בדיקת עדכון"}
          onPress={() => {
            setUpdateMsg("בודק…");
            checkAndApplyUpdate().then(setUpdateMsg, (e) => setUpdateMsg(`שגיאה: ${e instanceof Error ? e.message.slice(0, 120) : e}`));
          }}
        />
      </View>
    </ScrollView>
    </KeyboardScreen>
  );
}

export { ErrorBoundary } from "@/components/ScreenError";
