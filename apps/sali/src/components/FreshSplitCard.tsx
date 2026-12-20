// Split basket card: delivery for the dry items (cheapest store with its fee), and the fresh
// items bought in person at "הסופר הקרוב". Each item can move between the two parts.
import React, { useState } from "react";
import { Platform, Pressable, View } from "react-native";
import { router } from "expo-router";
import { ArrowLeftRight, Store, Truck } from "lucide-react-native";
import { chainNames, formatILS } from "@sali/core";
import { useApp } from "@/state/AppState";
import { canFill, noFillText } from "@/agent/fillSupport";
import { Card, Separator, T, TextButton } from "@/components/ui";
import { space, useColors } from "@/theme";

export function FreshSplitCard() {
  const c = useColors();
  const { freshSplit, basket, setInStore, myStore } = useApp();
  const [open, setOpen] = useState(false);
  if (!freshSplit || (!freshSplit.deliveryItemIds.length && !freshSplit.inStoreItemIds.length)) return null;
  const byId = new Map(basket.map((b) => [b.id, b]));
  const d = freshSplit.delivery;
  const atMine = myStore ? freshSplit.inStore.find((x) => x.chainId === myStore.chainId) : undefined;
  const cheapestInStore = [...freshSplit.inStore].sort((a, b) => a.subtotal - b.subtotal)[0];

  const row = (id: string, toStore: boolean) => {
    const b = byId.get(id);
    if (!b) return null;
    return (
      <View key={id} style={{ flexDirection: "row", alignItems: "center", gap: space.s, minHeight: 36 }}>
        <T style={{ flex: 1 }} numberOfLines={1}>
          {b.name} × {b.qty}
        </T>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={toStore ? "להעביר לסופר" : "להעביר למשלוח"}
          hitSlop={8}
          onPress={() => setInStore(id, toStore)}
          style={{ flexDirection: "row", alignItems: "center", gap: 4 }}
        >
          <ArrowLeftRight size={14} color={c.tint} />
          <T variant="footnote" color={c.tint}>
            {toStore ? "לסופר" : "למשלוח"}
          </T>
        </Pressable>
      </View>
    );
  };

  return (
    <Card style={{ padding: space.l, gap: space.s }}>
      <Pressable accessibilityRole="button" onPress={() => setOpen((o) => !o)} style={{ gap: space.xs }}>
        <T variant="footnote" color={c.textSecondary}>
          סל מפוצל: יבש במשלוח, טרי בסופר
        </T>
        <View style={{ flexDirection: "row", alignItems: "center", gap: space.s }}>
          <Truck size={18} color={c.textPrimary} />
          <T style={{ flex: 1 }}>
            {d ? `${d.name}: ${freshSplit.deliveryItemIds.length} פריטים` : "אין פריטים למשלוח"}
          </T>
          {d && <T variant="headline">{formatILS(d.total)}</T>}
        </View>
        {d && (
          <T variant="footnote" color={c.textSecondary}>
            כולל משלוח {formatILS(d.deliveryFee)}
            {d.belowMinBy > 0 ? ` · חסרים ${formatILS(d.belowMinBy)} למינימום הזמנה` : ""}
          </T>
        )}
        <View style={{ flexDirection: "row", alignItems: "center", gap: space.s }}>
          <Store size={18} color={c.textPrimary} />
          <T style={{ flex: 1 }}>
            {myStore ? `${chainNames[myStore.chainId]} ${myStore.name}` : "הסופר הקרוב לא נבחר"}: {freshSplit.inStoreItemIds.length} פריטים
          </T>
          {(atMine ?? cheapestInStore) && <T variant="headline">~{formatILS((atMine ?? cheapestInStore).subtotal)}</T>}
        </View>
        <T variant="footnote" color={c.textSecondary}>
          {atMine
            ? "מחיר משוער לפי מחירון האונליין של הרשת; בסניף הוא יכול להיות שונה."
            : cheapestInStore
              ? `משוער, לפי ${cheapestInStore.name} (הזולה לחלק הזה). בחרו את הסופר הקרוב לחישוב לפי הרשת שלו.`
              : ""}
        </T>
        <T variant="footnote" color={c.tint}>
          {open ? "הסתרת הפריטים" : "הפריטים בכל חלק, והעברה ביניהם"}
        </T>
        {Platform.OS === "android" && d && !canFill(d.chainId) && (
          <T variant="footnote" color={c.textSecondary}>
            {noFillText(d.name)}
          </T>
        )}
      </Pressable>
      {open && (
        <>
          <Separator />
          <T variant="subheadline" color={c.textSecondary}>
            משלוח
          </T>
          {freshSplit.deliveryItemIds.map((id) => row(id, true))}
          <Separator />
          <T variant="subheadline" color={c.textSecondary}>
            בסופר
          </T>
          {freshSplit.inStoreItemIds.map((id) => row(id, false))}
        </>
      )}
      <View style={{ flexDirection: "row", gap: space.l, flexWrap: "wrap" }}>
        <TextButton title={myStore ? "החלפת הסופר הקרוב" : "בחירת הסופר הקרוב"} onPress={() => router.push("/my-store")} />
        {Platform.OS === "android" && d && canFill(d.chainId) && (
          <TextButton title={`מילוי משלוח היבש ב${d.name}`} onPress={() => router.push(`/fill?chain=${d.chainId}&only=delivery`)} />
        )}
      </View>
    </Card>
  );
}
