import React, { useDeferredValue, useMemo, useState } from "react";
import { FlatList, Pressable, TextInput, View } from "react-native";
import { router } from "expo-router";
import { Check, Search } from "lucide-react-native";
import { chainNames, formatILS, search, type SearchHit } from "@sali/core";
import { useApp } from "@/state/AppState";
import { Separator, T, TextButton } from "@/components/ui";
import { space, type, useColors, webNoOutline } from "@/theme";

export default function AddScreen() {
  const c = useColors();
  const { searchIndex, addFromHit, basket, feeds } = useApp();
  const [q, setQ] = useState("");
  const deferred = useDeferredValue(q);
  const hits = useMemo(() => search(searchIndex, deferred), [searchIndex, deferred]);
  const [added, setAdded] = useState<Record<string, number>>({});

  const keyOf = (h: SearchHit) => `${h.codeChain ?? ""}:${h.code}`;
  const inBasket = (h: SearchHit) => basket.find((b) => b.code === h.code && b.codeChain === h.codeChain);

  return (
    <View style={{ flex: 1, backgroundColor: c.bgGrouped }}>
      <View style={{ padding: space.l, paddingBottom: space.s }}>
        <View style={{ flexDirection: "row", alignItems: "center", backgroundColor: c.bgSurface, borderRadius: 12, paddingHorizontal: space.m, height: 44, gap: space.s }}>
          <Search size={18} color={c.textSecondary} />
          <TextInput
            autoFocus
            value={q}
            onChangeText={setQ}
            placeholder="שם מוצר או ברקוד"
            placeholderTextColor={c.textSecondary}
            returnKeyType="search"
            style={[type.body, { flex: 1, color: c.textPrimary, textAlign: "right", writingDirection: "rtl" }, webNoOutline]}
          />
        </View>
        {!feeds.length && (
          <T variant="footnote" color={c.textSecondary} style={{ marginTop: space.s }}>
            המחירים עוד נטענים. החיפוש יעבוד ברגע שיסתיים.
          </T>
        )}
      </View>
      <FlatList
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={{ paddingHorizontal: space.l, paddingBottom: 40 }}
        data={hits}
        keyExtractor={keyOf}
        ItemSeparatorComponent={() => <Separator />}
        ListEmptyComponent={
          deferred.trim().length > 1 ? (
            <T variant="subheadline" color={c.textSecondary} style={{ padding: space.l }}>
              לא נמצא. נסו מילה אחרת, או את הברקוד שעל האריזה.
            </T>
          ) : undefined
        }
        renderItem={({ item, index }) => {
          const existing = inBasket(item);
          const count = added[keyOf(item)] ?? 0;
          return (
            <Pressable
              onPress={() => {
                addFromHit(item);
                setAdded((a) => ({ ...a, [keyOf(item)]: count + 1 }));
              }}
              style={({ pressed }) => ({
                backgroundColor: pressed ? c.stepper : c.bgSurface,
                paddingHorizontal: space.l,
                paddingVertical: space.m,
                flexDirection: "row",
                alignItems: "center",
                gap: space.m,
                borderTopLeftRadius: index === 0 ? 16 : 0,
                borderTopRightRadius: index === 0 ? 16 : 0,
                borderBottomLeftRadius: index === hits.length - 1 ? 16 : 0,
                borderBottomRightRadius: index === hits.length - 1 ? 16 : 0,
              })}
            >
              <View style={{ flex: 1 }}>
                <T numberOfLines={2}>{item.name}</T>
                <T variant="subheadline" color={c.textSecondary} numberOfLines={1}>
                  {Object.entries(item.prices)
                    .map(([chain, p]) => `${chainNames[chain] ?? chain} ${formatILS(p)}`)
                    .join(" · ")}
                  {item.weighted ? " · לק״ג" : ""}
                </T>
              </View>
              {(existing || count > 0) && (
                <View style={{ flexDirection: "row", alignItems: "center", gap: 4 }}>
                  <Check size={18} color={c.savings} />
                  <T variant="footnote" color={c.savings}>
                    {existing ? `בסל (${existing.qty})` : "נוסף"}
                  </T>
                </View>
              )}
            </Pressable>
          );
        }}
      />
      <View style={{ alignItems: "center", paddingBottom: space.xxl }}>
        <TextButton title="סיום" onPress={() => (router.canGoBack() ? router.back() : router.replace("/"))} />
      </View>
    </View>
  );
}
