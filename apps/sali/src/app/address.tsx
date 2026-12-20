// Delivery address: GPS ("המיקום שלי") or typed by hand, then checked on a map in Waze or
// Google Maps. Saved only on this phone.
import React, { useEffect, useRef, useState } from "react";
import { ActivityIndicator, AppState as RNAppState, Linking, Platform, Pressable, ScrollView, TextInput, View } from "react-native";
import { Stack, router, useLocalSearchParams } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { LocateFixed, MapIcon, Navigation } from "lucide-react-native";
import { addressProblem, editAddress, emptyAddress, formatAddress, navLinks, type DeliveryAddress } from "@sali/core";
import { useApp } from "@/state/AppState";
import { kv } from "@/storage/kv";
import { ADDRESS_ASKED_KEY } from "@/storage/keys";
import { canLocate, locateAddress, locateErrorText } from "@/location/locate";
import { Banner, Card, PrimaryButton, Separator, T, TextButton } from "@/components/ui";
import { space, type, useColors, webNoOutline } from "@/theme";
import { KeyboardScreen } from "@/components/KeyboardScreen";

function Field(props: { label: string; value: string; onChange: (v: string) => void; placeholder?: string; width?: number; testID?: string }) {
  const c = useColors();
  return (
    <View style={{ flexDirection: "row", alignItems: "center", minHeight: 48, paddingHorizontal: space.l, gap: space.m }}>
      <T style={{ width: props.width ?? 90 }}>{props.label}</T>
      <TextInput
        value={props.value}
        onChangeText={props.onChange}
        placeholder={props.placeholder}
        testID={props.testID}
        placeholderTextColor={c.textSecondary}
        autoCorrect={false}
        maxLength={60}
        style={[type.body, { flex: 1, color: c.textPrimary, textAlign: "right", writingDirection: "rtl", paddingVertical: space.s }, webNoOutline]}
      />
    </View>
  );
}

export default function AddressScreen() {
  const c = useColors();
  const insets = useSafeAreaInsets();
  const { first } = useLocalSearchParams<{ first?: string }>();
  const { address, setAddress } = useApp();
  const [draft, setDraft] = useState<DeliveryAddress>(address ?? emptyAddress);
  const [locating, setLocating] = useState(false);
  const [error, setError] = useState<string>();
  const [checkedIn, setCheckedIn] = useState<"waze" | "google" | null>(null);
  const [askConfirm, setAskConfirm] = useState(false);
  const leftForMap = useRef(false);

  useEffect(() => {
    void kv.set(ADDRESS_ASKED_KEY, "1");
  }, []);
  // Back from the navigation app: ask whether the pin was right.
  useEffect(() => {
    const sub = RNAppState.addEventListener("change", (st) => {
      if (st === "active" && leftForMap.current) {
        leftForMap.current = false;
        setAskConfirm(true);
      }
    });
    return () => sub.remove();
  }, []);

  const problem = addressProblem(draft);
  const set = (patch: Partial<DeliveryAddress>) => {
    setDraft((d) => editAddress(d, patch));
    setAskConfirm(false);
    setCheckedIn(null);
  };

  async function locate() {
    setError(undefined);
    setLocating(true);
    const r = await locateAddress();
    setLocating(false);
    if (!r.ok) {
      setError(locateErrorText(r));
      return;
    }
    // Keep entrance, floor and apartment the user already typed.
    setDraft((d) => ({ ...d, ...r.address, source: "gps", confirmedAt: undefined }));
    if (r.approximate) setError("הטלפון נתן מיקום משוער בלבד, אז הרחוב והמספר עלולים להיות לא נכונים. בדקו אותם, או אפשרו מיקום מדויק בהגדרות הטלפון.");
    setAskConfirm(false);
    setCheckedIn(null);
  }

  async function openMap(app: "waze" | "google") {
    const links = navLinks(draft);
    try {
      leftForMap.current = true;
      setCheckedIn(app);
      await Linking.openURL(app === "waze" ? links.waze : links.google);
      if (Platform.OS === "web") setAskConfirm(true);
    } catch {
      leftForMap.current = false;
      setError(app === "waze" ? "לא הצלחתי לפתוח את וייז. נסו את גוגל מפות." : "לא הצלחתי לפתוח את גוגל מפות. נסו את וייז.");
    }
  }

  function save(confirmed: boolean) {
    if (problem) return;
    setAddress({ ...draft, confirmedAt: confirmed ? Date.now() : undefined });
    if (router.canGoBack()) router.back();
    else router.replace("/");
  }

  return (
    <KeyboardScreen>
      <Stack.Screen options={{ title: "כתובת למשלוח" }} />
      <ScrollView contentContainerStyle={{ padding: space.l, gap: space.m, paddingBottom: 60 + insets.bottom }} keyboardShouldPersistTaps="handled">
        <T variant="subheadline" color={c.textSecondary}>
          {first ? "פעם אחת: לאן מביאים את הקניות? " : ""}
          הכתובת נשמרת רק בטלפון הזה. היא תשמש לבדוק אילו רשתות מגיעות אליכם ולמצוא את הסופר הקרוב. היא לא נשלחת לעוזר.
        </T>

        {canLocate && (
          <Pressable
            accessibilityRole="button"
            onPress={() => void locate()}
            disabled={locating}
            style={{ flexDirection: "row", alignItems: "center", justifyContent: "center", gap: space.s, minHeight: 50, borderRadius: 12, backgroundColor: c.bgSurface }}
          >
            {locating ? <ActivityIndicator color={c.tint} /> : <LocateFixed size={20} color={c.tint} />}
            <T color={c.tint} variant="headline">
              {locating ? "מאתר מיקום…" : "המיקום שלי"}
            </T>
          </Pressable>
        )}
        {error && <Banner tone="warning">{error}</Banner>}

        <Card>
          <Field label="עיר" value={draft.city} onChange={(v) => set({ city: v })} placeholder="לוד" testID="address-city" />
          <Separator />
          <Field label="רחוב" value={draft.street} onChange={(v) => set({ street: v })} testID="address-street" />
          <Separator />
          <Field label="מספר בית" value={draft.number} onChange={(v) => set({ number: v })} testID="address-number" />
          <Separator />
          <View style={{ flexDirection: "row" }}>
            <View style={{ flex: 1 }}>
              <Field label="כניסה" width={50} value={draft.entrance ?? ""} onChange={(v) => set({ entrance: v })} />
            </View>
            <View style={{ flex: 1 }}>
              <Field label="קומה" width={40} value={draft.floor ?? ""} onChange={(v) => set({ floor: v })} />
            </View>
            <View style={{ flex: 1 }}>
              <Field label="דירה" width={40} value={draft.apartment ?? ""} onChange={(v) => set({ apartment: v })} />
            </View>
          </View>
        </Card>
        {draft.source === "gps" && draft.lat != null && (
          <T variant="footnote" color={c.textSecondary}>
            מולא לפי המיקום. בדקו את מספר הבית: GPS יכול לטעות בכמה בתים.
          </T>
        )}

        <T variant="headline">בדיקה במפה</T>
        <T variant="subheadline" color={c.textSecondary}>
          {problem ? `${problem}.` : `פותחים את "${formatAddress(draft)}" באפליקציית ניווט ובודקים שהנעץ נמצא על הבית הנכון.`}
        </T>
        <View style={{ flexDirection: "row", gap: space.m }}>
          {(["waze", "google"] as const).map((app) => (
            <Pressable
              key={app}
              accessibilityRole="button"
              disabled={!!problem}
              onPress={() => void openMap(app)}
              style={{ flex: 1, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: space.s, minHeight: 48, borderRadius: 12, backgroundColor: c.bgSurface, opacity: problem ? 0.4 : 1 }}
            >
              {app === "waze" ? <Navigation size={18} color={c.tint} /> : <MapIcon size={18} color={c.tint} />}
              <T color={c.tint}>{app === "waze" ? "וייז" : "גוגל מפות"}</T>
            </Pressable>
          ))}
        </View>

        {askConfirm && !problem && (
          <Card style={{ padding: space.l, gap: space.s }}>
            <T variant="headline">הנעץ היה על הבית הנכון?</T>
            <PrimaryButton title="כן, זו הכתובת – שמירה" onPress={() => save(true)} />
            <TextButton title="לא, אתקן את הכתובת" onPress={() => setAskConfirm(false)} />
          </Card>
        )}
        {!askConfirm && (
          <PrimaryButton title={checkedIn ? "שמירה" : "שמירה בלי בדיקה במפה"} disabled={!!problem} onPress={() => save(false)} />
        )}
        {first ? (
          <TextButton title="אחר כך" color={c.textSecondary} onPress={() => router.back()} />
        ) : address ? (
          <TextButton
            title="מחיקת הכתובת מהטלפון"
            color={c.critical}
            onPress={() => {
              setAddress(null);
              router.back();
            }}
          />
        ) : null}
      </ScrollView>
    </KeyboardScreen>
  );
}

export { ErrorBoundary } from "@/components/ScreenError";
