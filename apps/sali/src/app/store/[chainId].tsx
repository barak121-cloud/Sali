import { useSafeAreaInsets } from "react-native-safe-area-context";
import React from "react";
import { FlatList, Platform, View } from "react-native";
import { Stack, router, useLocalSearchParams } from "expo-router";
import { SUPPORTED_FILL_CHAINS } from "@sali/site-scripts";
import { formatILS } from "@sali/core";
import { useApp } from "@/state/AppState";
import { Separator, T, TextButton } from "@/components/ui";
import { space, useColors } from "@/theme";

export default function StoreBreakdown() {
  const c = useColors();
  const insets = useSafeAreaInsets();
  const { chainId } = useLocalSearchParams<{ chainId: string }>();
  const { quote } = useApp();
  const s = quote?.stores.find((x) => x.chainId === chainId);
  if (!s) return null;
  const lines = [...s.lines].sort((a, b) => Number(b.missing) - Number(a.missing));

  return (
    <View style={{ flex: 1 }}>
      <Stack.Screen options={{ title: s.name }} />
      <FlatList
        contentContainerStyle={{ padding: space.l, paddingBottom: 40 + insets.bottom }}
        data={lines}
        keyExtractor={(l) => l.itemId}
        ListHeaderComponent={
          <View style={{ marginBottom: space.m, gap: 2 }}>
            <T variant="title1" ltr>{formatILS(s.total)}</T>
            <T variant="footnote" color={c.textSecondary}>
              מוצרים {formatILS(s.subtotal)} · משלוח {formatILS(s.deliveryFee)}
              {s.missingCost ? ` · חסרים ${formatILS(s.missingCost)}` : ""}
              {s.promoSaving ? ` · מבצעים −${formatILS(s.promoSaving)}` : ""}
            </T>
            {Platform.OS === "android" && SUPPORTED_FILL_CHAINS.includes(s.chainId) && (
              // Fill this store even when it is not the winner (the user's choice, and for testing).
              <TextButton title={`מילוי עגלה ב${s.name}`} onPress={() => router.push(`/fill?chain=${s.chainId}`)} />
            )}
          </View>
        }
        ItemSeparatorComponent={() => <Separator />}
        renderItem={({ item, index }) => (
          <View
            style={{
              backgroundColor: c.bgSurface,
              flexDirection: "row",
              alignItems: "center",
              paddingHorizontal: space.l,
              paddingVertical: space.m,
              gap: space.m,
              borderTopLeftRadius: index === 0 ? 16 : 0,
              borderTopRightRadius: index === 0 ? 16 : 0,
              borderBottomLeftRadius: index === lines.length - 1 ? 16 : 0,
              borderBottomRightRadius: index === lines.length - 1 ? 16 : 0,
            }}
          >
            <View style={{ flex: 1 }}>
              <T numberOfLines={2}>{item.name}</T>
              <T variant="subheadline" color={item.missing ? c.warning : c.textSecondary}>
                {item.missing
                  ? "חסר כאן · תומחר לפי החנות הזולה האחרת"
                  : `${item.qty} × ${formatILS(item.match!.price)}${item.estimated ? " · משוער" : ""}`}
              </T>
              {item.promoDesc && !item.missing && (
                <T variant="footnote" color={c.savings} numberOfLines={1}>
                  מבצע: {item.promoDesc} (−{formatILS(item.regularAmount - item.amount)})
                </T>
              )}
            </View>
            <T ltr color={item.missing ? c.textSecondary : c.textPrimary}>
              {formatILS(item.amount)}
            </T>
          </View>
        )}
      />
    </View>
  );
}

export { ErrorBoundary } from "@/components/ScreenError";
