// "הסופר הקרוב": the branch where the fresh part of the split basket is bought in person.
// Branches in the user's city first; with a GPS point from "המיקום שלי", sorted by distance
// (the branches' public addresses go to the phone's geocoder, the user's point does not leave).
import React, { useEffect, useMemo, useState } from "react";
import { ActivityIndicator, Pressable, ScrollView, TextInput, View } from "react-native";
import { Stack, router } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { branchPlace, branchesInCity, chainNames, distanceKm, type Branch } from "@sali/core";
import { useApp } from "@/state/AppState";
import { loadBranches, loadPlaceCache, savePlaceCache } from "@/state/branches";
import { geocodePlace } from "@/location/locate";
import { Banner, Card, Separator, T, TextButton } from "@/components/ui";
import { space, type, useColors, webNoOutline } from "@/theme";
import { KeyboardScreen } from "@/components/KeyboardScreen";

type Row = Branch & { km?: number };
const keyOf = (b: Branch) => `${b.chainId}:${b.storeId}`;

export default function MyStoreScreen() {
  const c = useColors();
  const insets = useSafeAreaInsets();
  const { address, myStore, setMyStore } = useApp();
  const [all, setAll] = useState<Branch[] | null>(null);
  const [q, setQ] = useState("");
  const [rows, setRows] = useState<Row[]>([]);
  const [measuring, setMeasuring] = useState(false);
  const [note, setNote] = useState<string>();

  useEffect(() => {
    void loadBranches().then(setAll, () => setAll([]));
  }, []);

  const local = useMemo(() => (all && address ? branchesInCity(all, address.city) : []), [all, address]);
  useEffect(() => setRows(local), [local]);

  const searched = useMemo(() => {
    const t = q.trim();
    if (!t || !all) return null;
    return all.filter((b) => `${b.name} ${b.address} ${chainNames[b.chainId] ?? ""}`.includes(t)).slice(0, 40);
  }, [q, all]);

  async function sortByDistance() {
    if (!address?.lat || !address?.lon) return;
    setMeasuring(true);
    setNote(undefined);
    const cache = await loadPlaceCache();
    const home = { lat: address.lat, lon: address.lon };
    const out: Row[] = [];
    for (const b of rows.slice(0, 20)) {
      const k = keyOf(b);
      if (!(k in cache)) cache[k] = await geocodePlace(branchPlace(b, address.city));
      const p = cache[k];
      out.push(p ? { ...b, ...p, km: Math.round(distanceKm(home, { lat: p.lat, lon: p.lon }) * 10) / 10 } : b);
    }
    await savePlaceCache(cache);
    out.sort((x, y) => (x.km ?? 999) - (y.km ?? 999));
    setRows([...out, ...rows.slice(20)]);
    if (out.every((r) => r.km === undefined)) setNote("לא הצלחתי למצוא את הסניפים על המפה. אפשר לבחור מהרשימה.");
    setMeasuring(false);
  }

  const list = searched ?? rows;
  return (
    <KeyboardScreen>
    <ScrollView contentContainerStyle={{ padding: space.l, gap: space.m, paddingBottom: 60 + insets.bottom }} keyboardShouldPersistTaps="handled">
      <Stack.Screen options={{ title: "הסופר הקרוב" }} />
      <T variant="subheadline" color={c.textSecondary}>
        כאן קונים בעצמכם את המוצרים הטריים מהסל המפוצל. הבחירה נשמרת רק בטלפון.
      </T>
      {myStore && (
        <Card style={{ padding: space.l, gap: space.xs }}>
          <T variant="headline">
            עכשיו: {chainNames[myStore.chainId]} · {myStore.name}
          </T>
          {!!myStore.address && <T color={c.textSecondary}>{myStore.address}</T>}
          <TextButton title="ביטול הבחירה" color={c.textSecondary} onPress={() => setMyStore(null)} />
        </Card>
      )}
      <TextInput
        value={q}
        onChangeText={setQ}
        placeholder="חיפוש סניף לפי שם, רחוב או רשת"
        placeholderTextColor={c.textSecondary}
        style={[type.body, { color: c.textPrimary, backgroundColor: c.bgSurface, borderRadius: 12, padding: space.m, textAlign: "right", writingDirection: "rtl" }, webNoOutline]}
      />
      {!all && <ActivityIndicator />}
      {all && !address && <Banner tone="warning">כדי להציג קודם סניפים בעיר שלך, הגדירו כתובת למשלוח.</Banner>}
      {all && address && !searched && (
        <View style={{ flexDirection: "row", alignItems: "center", gap: space.m }}>
          <T style={{ flex: 1 }} variant="footnote" color={c.textSecondary}>
            {rows.length ? `${rows.length} סניפים ב${address.city}` : `לא מצאתי סניפים ב${address.city}. חפשו לפי שם.`}
          </T>
          {address.lat && rows.length > 1 ? (
            <TextButton title={measuring ? "מודד…" : "מיון לפי מרחק"} onPress={() => void sortByDistance()} />
          ) : null}
        </View>
      )}
      {all && address && !address.lat && !searched && rows.length > 1 && (
        <T variant="footnote" color={c.textSecondary}>
          למיון לפי מרחק: במסך הכתובת לוחצים "המיקום שלי".
        </T>
      )}
      {note && <Banner tone="warning">{note}</Banner>}
      {list.length > 0 && (
        <Card>
          {list.map((b, i) => (
            <View key={keyOf(b)}>
              {i > 0 && <Separator />}
              <Pressable
                accessibilityRole="button"
                onPress={() => {
                  setMyStore({ ...b });
                  router.back();
                }}
                style={{ padding: space.l, gap: 2 }}
              >
                <View style={{ flexDirection: "row" }}>
                  <T variant="headline" style={{ flex: 1 }}>
                    {chainNames[b.chainId] ?? b.chainId} · {b.name}
                  </T>
                  {(b as Row).km !== undefined && <T color={c.textSecondary}>{(b as Row).km} ק"מ</T>}
                </View>
                {!!b.address && <T variant="footnote" color={c.textSecondary}>{b.address}</T>}
              </Pressable>
            </View>
          ))}
        </Card>
      )}
    </ScrollView>
    </KeyboardScreen>
  );
}

export { ErrorBoundary } from "@/components/ScreenError";
