import { useSafeAreaInsets } from "react-native-safe-area-context";
import React, { useState } from "react";
import { Platform, ScrollView, Switch, TextInput, View } from "react-native";
import { router } from "expo-router";
import Constants from "expo-constants";
import { chainNames, config, formatAddress, formatAge, hoursOld } from "@sali/core";
import { useApp } from "@/state/AppState";
import { checkAndApplyUpdate, updatesInfo } from "@/updates";
import { Banner, Card, SectionTitle, Separator, T, TextButton } from "@/components/ui";
import { space, type, useColors, webNoOutline } from "@/theme";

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
  const { settings, setTerms, setClub, feedIndex, feedStatus, feedError, refreshFeeds, collectNow, collecting, collectLog, uploadCode, setUploadCode, address } = useApp();
  const [codeDraft, setCodeDraft] = useState<string | null>(null);
  const [updateMsg, setUpdateMsg] = useState<string>();

  return (
    <ScrollView contentContainerStyle={{ paddingBottom: 60 + insets.bottom }}>
      <SectionTitle>כתובת למשלוח</SectionTitle>
      <Card style={{ marginHorizontal: space.l, padding: space.l, gap: space.xs }}>
        <T>{address ? formatAddress(address, true) : "לא הוגדרה"}</T>
        {address && (
          <T variant="footnote" color={address.confirmedAt ? c.textSecondary : c.warning}>
            {address.confirmedAt ? "נבדקה במפה" : "לא נבדקה במפה"}
            {address.source === "gps" ? " · מולאה לפי המיקום" : ""}
          </T>
        )}
        <TextButton title={address ? "שינוי" : "הגדרה"} onPress={() => router.push("/address")} />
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
                  onChangeText={setCodeDraft}
                  onEndEditing={() => { if (codeDraft !== null) setUploadCode(codeDraft); setCodeDraft(null); }}
                  onBlur={() => { if (codeDraft !== null) setUploadCode(codeDraft); setCodeDraft(null); }}
                  secureTextEntry
                  autoCapitalize="none"
                  autoCorrect={false}
                  placeholder="לא הוגדר"
                  placeholderTextColor={c.textSecondary}
                  style={[type.body, { color: c.tint, width: 150, textAlign: "left", writingDirection: "ltr" }, webNoOutline]}
                />
              </View>
            </Card>
            <T variant="footnote" color={c.textSecondary}>
              נאסף לבד בפתיחת האפליקציה, כשהמחירים בני יותר מ-{config.autoCollectHours} שעות.
            </T>
            <TextButton title={collecting ? "אוסף… (יכול לקחת כמה דקות)" : "איסוף מחירים עכשיו"} onPress={() => void collectNow()} />
            {collectLog.map((l, i) => (
              <T key={i} variant="footnote" color={c.textSecondary}>
                {l}
              </T>
            ))}
          </>
        )}
      </View>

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
  );
}
