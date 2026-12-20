import React, { useDeferredValue, useMemo, useState } from "react";
import { ActivityIndicator, FlatList, Pressable, TextInput, View } from "react-native";
import { router } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { Check, ChevronDown, ChevronLeft, ClipboardList, Search } from "lucide-react-native";
import { chainNames, formatILS, search, searchTypes, type CatalogType } from "@sali/core";
import { useApp } from "@/state/AppState";
import { Separator, T, TextButton } from "@/components/ui";
import { space, type, useColors, webNoOutline } from "@/theme";
import { KeyboardScreen } from "@/components/KeyboardScreen";

const priceLine = (prices: Record<string, number>) =>
  Object.entries(prices)
    .sort((a, b) => a[1] - b[1])
    .map(([chain, p]) => `${chainNames[chain] ?? chain} ${formatILS(p)}`)
    .join(" · ");

export default function AddScreen() {
  const c = useColors();
  const insets = useSafeAreaInsets();
  const { getSearchIndex, catalog, addFromHit, addProduct, addType, basket, feeds } = useApp();
  const [q, setQ] = useState("");
  const deferred = useDeferredValue(q.trim());
  const [open, setOpen] = useState<string | null>(null);
  const [flash, setFlash] = useState<string | null>(null);
  const isCode = /^\d{5,14}$/.test(deferred);

  const types = useMemo(() => (catalog && !isCode && deferred.length > 1 ? searchTypes(catalog, deferred) : []), [catalog, deferred, isCode]);
  const codeHits = useMemo(() => (isCode ? search(getSearchIndex(), deferred) : []), [getSearchIndex, deferred, isCode]);

  const done = (key: string) => {
    setFlash(key);
    setTimeout(() => setFlash((f) => (f === key ? null : f)), 1200);
  };
  const inBasketType = (t: CatalogType) => basket.find((b) => b.mode === "any" && b.sig === t.sig);
  const inBasketCode = (code: string, codeChain?: string) => basket.find((b) => b.mode === "exact" && b.code === code && b.codeChain === codeChain);

  const added = (key: string, qty?: number) =>
    flash === key || qty ? (
      <View style={{ flexDirection: "row", alignItems: "center", gap: 4 }}>
        <Check size={16} color={c.savings} />
        <T variant="footnote" color={c.savings}>{qty ? `בסל (${qty})` : "נוסף"}</T>
      </View>
    ) : null;

  const renderType = ({ item: t, index }: { item: CatalogType; index: number }) => {
    const expanded = open === t.sig;
    const min = Math.min(...Object.values(t.minPrice));
    const first = index === 0;
    const last = index === types.length - 1;
    return (
      <View
        style={{
          backgroundColor: c.bgSurface,
          borderTopLeftRadius: first ? 16 : 0, borderTopRightRadius: first ? 16 : 0,
          borderBottomLeftRadius: last ? 16 : 0, borderBottomRightRadius: last ? 16 : 0,
        }}
      >
        <Pressable
          testID={`add-type-${index}`}
          onPress={() => setOpen(expanded ? null : t.sig)}
          style={{ flexDirection: "row", alignItems: "center", gap: space.m, paddingHorizontal: space.l, paddingVertical: space.m }}
        >
          <View style={{ flex: 1 }}>
            <T variant="headline">{t.label}</T>
            <T variant="subheadline" color={c.textSecondary}>
              {t.products.length} מוצרים · מ-{formatILS(min)}
            </T>
          </View>
          {added(t.sig, inBasketType(t)?.qty)}
          {expanded ? <ChevronDown size={18} color={c.textSecondary} /> : <ChevronLeft size={18} color={c.textSecondary} />}
        </Pressable>
        {expanded && (
          <View style={{ backgroundColor: c.bgGrouped + "80" }}>
            <Pressable
              onPress={() => {
                addType(t);
                done(t.sig);
              }}
              style={({ pressed }) => ({ paddingHorizontal: space.xl, paddingVertical: space.m, backgroundColor: pressed ? c.stepper : "transparent" })}
            >
              <T variant="headline" color={c.tint}>ללא העדפת מותג</T>
              <T variant="subheadline" color={c.textSecondary}>
                סלי יבחר את הזול מהסוג הזה בכל רשת · {priceLine(t.minPrice)}
              </T>
            </Pressable>
            {t.products.map((p) => {
              const key = `${p.codeChain ?? ""}:${p.code}`;
              return (
                <View key={key}>
                  <Separator inset={space.xl} />
                  <Pressable
                    onPress={() => {
                      addProduct(p);
                      done(key);
                    }}
                    style={({ pressed }) => ({
                      flexDirection: "row", alignItems: "center", gap: space.m,
                      paddingHorizontal: space.xl, paddingVertical: space.s, backgroundColor: pressed ? c.stepper : "transparent",
                    })}
                  >
                    <View style={{ flex: 1 }}>
                      <T numberOfLines={2}>{p.maker ? `${p.maker} · ${p.name}` : p.name}</T>
                      <T variant="footnote" color={c.textSecondary}>{priceLine(p.prices)}</T>
                    </View>
                    {added(key, inBasketCode(p.code, p.codeChain)?.qty)}
                  </Pressable>
                </View>
              );
            })}
          </View>
        )}
        {!last && <Separator />}
      </View>
    );
  };

  return (
    <KeyboardScreen style={{ backgroundColor: c.bgGrouped }}>
      <View style={{ padding: space.l, paddingBottom: space.s, gap: space.s }}>
        <View style={{ flexDirection: "row", alignItems: "center", backgroundColor: c.bgSurface, borderRadius: 12, paddingHorizontal: space.m, height: 44, gap: space.s }}>
          <Search size={18} color={c.textSecondary} />
          <TextInput
            autoFocus
            value={q}
            onChangeText={(v) => {
              setQ(v);
              setOpen(null);
            }}
            placeholder="מה להוסיף? למשל חלב, או ברקוד"
            testID="add-search"
            placeholderTextColor={c.textSecondary}
            returnKeyType="search"
            style={[type.body, { flex: 1, color: c.textPrimary, textAlign: "right", writingDirection: "rtl" }, webNoOutline]}
          />
        </View>
        <Pressable onPress={() => router.push("/paste")} style={{ flexDirection: "row", alignItems: "center", gap: space.s, minHeight: 36 }}>
          <ClipboardList size={18} color={c.tint} />
          <T color={c.tint}>הדבקת רשימת קניות שלמה</T>
        </Pressable>
        {!feeds.length && <T variant="footnote" color={c.textSecondary}>המחירים עוד נטענים. החיפוש יעבוד ברגע שיסתיים.</T>}
        {feeds.length > 0 && !catalog && (
          <View style={{ flexDirection: "row", gap: space.s, alignItems: "center" }}>
            <ActivityIndicator size="small" />
            <T variant="footnote" color={c.textSecondary}>מסדר את המוצרים לפי סוגים…</T>
          </View>
        )}
      </View>
      {isCode ? (
        <FlatList
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={{ paddingHorizontal: space.l, paddingBottom: 20 }}
          data={codeHits}
          keyExtractor={(h) => `${h.codeChain ?? ""}:${h.code}`}
          ItemSeparatorComponent={() => <Separator />}
          renderItem={({ item: h }) => {
            const key = `${h.codeChain ?? ""}:${h.code}`;
            return (
              <Pressable
                onPress={() => {
                  addFromHit(h);
                  done(key);
                }}
                style={{ backgroundColor: c.bgSurface, padding: space.l, flexDirection: "row", gap: space.m, alignItems: "center" }}
              >
                <View style={{ flex: 1 }}>
                  <T numberOfLines={2}>{h.name}</T>
                  <T variant="subheadline" color={c.textSecondary}>{priceLine(h.prices)}</T>
                </View>
                {added(key, inBasketCode(h.code, h.codeChain)?.qty)}
              </Pressable>
            );
          }}
        />
      ) : (
        <FlatList
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={{ paddingHorizontal: space.l, paddingBottom: 20 }}
          data={types.map((h) => h.type)}
          keyExtractor={(t) => t.sig}
          renderItem={renderType}
          ListEmptyComponent={
            deferred.length > 1 && catalog ? (
              <T variant="subheadline" color={c.textSecondary} style={{ padding: space.l }}>
                לא נמצא. נסו מילה אחרת, או את הברקוד שעל האריזה.
              </T>
            ) : undefined
          }
        />
      )}
      <View style={{ alignItems: "center", paddingTop: space.s, paddingBottom: space.l + insets.bottom, borderTopWidth: 1, borderColor: c.separator, backgroundColor: c.bgGrouped }}>
        <TextButton title="סיום" onPress={() => (router.canGoBack() ? router.back() : router.replace("/"))} />
      </View>
    </KeyboardScreen>
  );
}

export { ErrorBoundary } from "@/components/ScreenError";
