import { useSafeAreaInsets } from "react-native-safe-area-context";
import React, { useEffect } from "react";
import { ActivityIndicator, FlatList, Pressable, View } from "react-native";
import { Link, Stack, router } from "expo-router";
import { MapPin, Plus, Settings as SettingsIcon, Trash2 } from "lucide-react-native";
import { formatILS } from "@sali/core";
import { useApp } from "@/state/AppState";
import { Banner, Card, PrimaryButton, QtyStepper, Separator, T } from "@/components/ui";
import { BotButton } from "@/components/BotButton";
import { kv } from "@/storage/kv";
import { ADDRESS_ASKED_KEY } from "@/storage/keys";
import { space, useColors } from "@/theme";

export default function BasketScreen() {
  const c = useColors();
  const insets = useSafeAreaInsets();
  const { ready, basket, setQty, removeItem, quote, feeds, feedStatus, catalog, address, collecting, collectingAuto } = useApp();
  const active = basket.filter((b) => b.qty > 0).length;

  // First run: ask once for the delivery address (GPS or typed). "אחר כך" never asks again;
  // the address can be set later from the line below or from Settings.
  useEffect(() => {
    if (!ready || address) return;
    void kv.get(ADDRESS_ASKED_KEY).then((asked) => {
      if (!asked) router.push("/address?first=1");
    });
  }, [ready, address]);

  return (
    <View style={{ flex: 1 }}>
      <Stack.Screen
        options={{
          headerRight: () => (
            <Link href="/settings" asChild>
              <Pressable accessibilityLabel="הגדרות" hitSlop={10}>
                <SettingsIcon size={22} color={c.tint} />
              </Pressable>
            </Link>
          ),
          headerLeft: () => (
            <Link href="/add" asChild>
              <Pressable accessibilityLabel="הוספת פריט" hitSlop={10}>
                <Plus size={26} color={c.tint} />
              </Pressable>
            </Link>
          ),
        }}
      />
      {!ready ? (
        <ActivityIndicator style={{ marginTop: 40 }} />
      ) : (
        <FlatList
          contentContainerStyle={{ padding: space.l, paddingBottom: 140 + insets.bottom }}
          data={basket}
          keyExtractor={(i) => i.id}
          ListHeaderComponent={
            <View style={{ gap: space.m, marginBottom: space.m }}>
              {!feeds.length && feedStatus === "loading" && <Banner tone="warning">טוען מחירים מהרשתות…</Banner>}
              {!feeds.length && feedStatus === "error" && <Banner tone="critical">אין חיבור לקובץ המחירים. הסל נשמר, ואפשר לנסות שוב בהגדרות.</Banner>}
              {collecting && collectingAuto && (
                <View style={{ flexDirection: "row", alignItems: "center", gap: space.s }}>
                  <ActivityIndicator size="small" color={c.textSecondary} />
                  <T variant="footnote" color={c.textSecondary}>
                    מעדכן מחירים ומבצעים של ויקטורי, קרפור וחצי חינם…
                  </T>
                </View>
              )}
              {!address && (
                <Pressable accessibilityRole="button" onPress={() => router.push("/address")} style={{ flexDirection: "row", alignItems: "center", gap: space.s }}>
                  <MapPin size={16} color={c.tint} />
                  <T variant="subheadline" color={c.tint}>
                    הגדרת כתובת למשלוח
                  </T>
                </Pressable>
              )}
              <T variant="subheadline" color={c.textSecondary}>
                {basket.length ? `${active} פריטים השבוע` : ""}
              </T>
            </View>
          }
          ListEmptyComponent={
            <Card style={{ padding: space.xl, gap: space.m }}>
              <T variant="headline">הסל ריק</T>
              <T variant="subheadline" color={c.textSecondary}>
                מוסיפים פעם אחת את מה שקונים כל שבוע. סלי משווה את הסל בין רמי לוי לשופרסל.
              </T>
              <PrimaryButton title="הוספת פריט ראשון" onPress={() => router.push("/add")} />
            </Card>
          }
          renderItem={({ item, index }) => {
            const prices =
              item.mode === "any" && item.sig && catalog
                ? Object.values(catalog.types.get(item.sig)?.minPrice ?? {})
                : feeds
                    .map((f) => (item.codeChain && item.codeChain !== f.chainId ? undefined : f.items.get(item.code)?.price))
                    .filter((p): p is number => p !== undefined);
            const low = prices.length ? Math.min(...prices) : undefined;
            const first = index === 0;
            const last = index === basket.length - 1;
            return (
              <View
                style={{
                  backgroundColor: c.bgSurface,
                  borderTopLeftRadius: first ? 16 : 0,
                  borderTopRightRadius: first ? 16 : 0,
                  borderBottomLeftRadius: last ? 16 : 0,
                  borderBottomRightRadius: last ? 16 : 0,
                }}
              >
                <View style={{ flexDirection: "row", alignItems: "center", minHeight: 56, paddingHorizontal: space.l, paddingVertical: space.s, gap: space.m }}>
                  <View style={{ flex: 1, opacity: item.qty === 0 ? 0.45 : 1 }}>
                    <T numberOfLines={2}>{item.name}</T>
                    <T variant="subheadline" color={c.textSecondary} numberOfLines={1}>
                      {[item.mode === "any" ? "ללא העדפת מותג" : item.maker, low !== undefined ? `מ-${formatILS(low)}` : catalog || item.mode !== "any" ? "לא נמצא ברשתות" : ""]
                        .filter(Boolean)
                        .join(" · ")}
                    </T>
                  </View>
                  {item.qty === 0 && (
                    <Pressable accessibilityLabel="מחיקה מהסל" onPress={() => removeItem(item.id)} hitSlop={8}>
                      <Trash2 size={20} color={c.critical} />
                    </Pressable>
                  )}
                  <QtyStepper value={item.qty} onChange={(v) => setQty(item.id, v)} />
                </View>
                {!last && <Separator />}
              </View>
            );
          }}
        />
      )}
      {quote && quote.winner && (
        <View style={{ position: "absolute", left: 0, right: 0, bottom: 0, padding: space.l, paddingBottom: space.l + insets.bottom, backgroundColor: c.bgGrouped + "F2", gap: space.s }}>
          <T variant="footnote" color={c.textSecondary} style={{ textAlign: "center" }}>
            {quote.winnerIsFallback
              ? quote.winner.belowMinBy > 0
                ? `${quote.winner.name} · ${formatILS(quote.winner.total)} · חסרים ${formatILS(quote.winner.belowMinBy)} למינימום`
                : `${quote.winner.name} · ${formatILS(quote.winner.total)} · כיסוי חלקי`
              : `הכי משתלם: ${quote.winner.name} · ${formatILS(quote.winner.total)}`}
          </T>
          <PrimaryButton title="השוואה" onPress={() => router.push("/results")} />
        </View>
      )}
      {/* BOT-1: above the bottom bar, never over the main button */}
      <BotButton screen="basket" raised={quote && quote.winner ? 110 : 0} />
    </View>
  );
}

export { ErrorBoundary } from "@/components/ScreenError";
