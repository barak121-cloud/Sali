import React from "react";
import { Platform, Pressable, ScrollView, View } from "react-native";
import { router } from "expo-router";
import { ChevronLeft } from "lucide-react-native";
import { config, formatAge, formatILS, hoursOld } from "@sali/core";
import { useApp } from "@/state/AppState";
import { Banner, Card, PrimaryButton, SectionTitle, Separator, T } from "@/components/ui";
import { space, useColors } from "@/theme";

export default function ResultsScreen() {
  const c = useColors();
  const { quote } = useApp();

  if (!quote || !quote.winner) {
    return (
      <View style={{ padding: space.l }}>
        <Banner tone="warning">אין עדיין מה להשוות. מוסיפים פריטים לסל, ומחכים שהמחירים ייטענו.</Banner>
      </View>
    );
  }
  const w = quote.winner;
  const others = quote.stores.filter((s) => s.chainId !== w.chainId);
  const nextBest = others[0];
  const saving = nextBest ? nextBest.total - w.total : 0;
  const stale = (hoursOld(w.updatedAt) ?? 0) > config.staleHours;

  return (
    <ScrollView contentContainerStyle={{ padding: space.l, paddingBottom: 60, gap: space.m }}>
      <T variant="footnote" color={c.textSecondary}>
        {quote.itemCount} פריטים · מחירי מדף, בלי מבצעים (המבצעים נכנסים בגרסה הבאה)
      </T>

      <Pressable onPress={() => router.push(`/store/${w.chainId}`)}>
        <Card style={{ padding: space.xl, gap: space.s }}>
          <T variant="headline">{w.name}</T>
          <T variant="title1" ltr>
            {formatILS(w.total)}
          </T>
          {quote.winnerIsFallback ? (
            <T variant="headline" color={c.warning}>
              {w.coverage < config.minCoverage ? "אף חנות לא מכסה 90% מהסל. זו עם הכיסוי הגבוה" : `חסרים ${formatILS(w.belowMinBy)} למינימום הזמנה`}
            </T>
          ) : (
            saving > 0 && (
              <T variant="headline" color={c.savings}>
                חוסך {formatILS(saving)} מול {nextBest?.name}
              </T>
            )
          )}
          <T variant="footnote" color={c.textSecondary}>
            מוצרים {formatILS(w.subtotal)} · משלוח {formatILS(w.deliveryFee)}
          </T>
          {w.missingCount > 0 && (
            <T variant="footnote" color={c.warning}>
              חסרים {w.missingCount} פריטים (תומחרו לפי החנות השנייה)
            </T>
          )}
          <T variant="footnote" color={stale ? c.warning : c.textSecondary}>
            מחירים עודכנו {formatAge(w.updatedAt)}
          </T>
        </Card>
      </Pressable>

      {quote.split && (
        <Card style={{ padding: space.l, gap: space.xs }}>
          <T variant="footnote" color={c.textSecondary}>
            פיצול
          </T>
          <T>
            {quote.split.parts.map((p) => `${p.name}: ${p.itemIds.length} פריטים`).join(" · ")}
          </T>
          <T variant="headline" color={c.savings}>
            חוסך עוד {formatILS(quote.split.saving)} (כולל שני משלוחים)
          </T>
        </Card>
      )}

      {others.length > 0 && <SectionTitle>חנויות נוספות</SectionTitle>}
      {others.length > 0 && (
        <Card>
          {others.map((s, i) => (
            <View key={s.chainId}>
              <Pressable
                onPress={() => router.push(`/store/${s.chainId}`)}
                style={{ flexDirection: "row", alignItems: "center", minHeight: 56, paddingHorizontal: space.l, gap: space.m }}
              >
                <View style={{ flex: 1 }}>
                  <T>{s.name}</T>
                  <T variant="subheadline" color={c.textSecondary}>
                    {[
                      s.missingCount ? `חסרים ${s.missingCount}` : "כל הפריטים",
                      s.belowMinBy ? `חסרים ${formatILS(s.belowMinBy)} למינימום` : "",
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                  </T>
                </View>
                <View style={{ alignItems: "flex-end" }}>
                  <T ltr>{formatILS(s.total)}</T>
                  <T variant="subheadline" color={c.textSecondary} ltr>
                    +{formatILS(s.total - w.total)}
                  </T>
                </View>
                <ChevronLeft size={18} color={c.textSecondary} />
              </Pressable>
              {i < others.length - 1 && <Separator />}
            </View>
          ))}
        </Card>
      )}

      {quote.unpriced.length > 0 && (
        <Banner tone="warning">
          {quote.unpriced.length} פריטים לא נמצאו באף רשת ולא נספרו: {quote.unpriced.map((u) => u.name).join(", ")}
        </Banner>
      )}

      <View style={{ marginTop: space.l, gap: space.s }}>
        {Platform.OS === "android" ? (
          <PrimaryButton title={`בדיקת סוכן ב${w.name}`} onPress={() => router.push(`/agent?chain=${w.chainId}`)} />
        ) : (
          <T variant="footnote" color={c.textSecondary} style={{ textAlign: "center" }}>
            מילוי העגלה באתר יגיע אחרי שבדיקת הסוכן באנדרואיד תעבור.
          </T>
        )}
      </View>
    </ScrollView>
  );
}
