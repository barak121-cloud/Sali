import { useSafeAreaInsets } from "react-native-safe-area-context";
import React from "react";
import { Platform, Pressable, ScrollView, View } from "react-native";
import { router } from "expo-router";
import { ChevronLeft } from "lucide-react-native";
import { config, coverageOf, formatAge, formatILS, hoursOld } from "@sali/core";
import { useApp } from "@/state/AppState";
import { Banner, Card, PrimaryButton, SectionTitle, Separator, T, TextButton } from "@/components/ui";
import { BotButton } from "@/components/BotButton";
import { FreshSplitCard } from "@/components/FreshSplitCard";
import { canFill, noFillText } from "@/agent/fillSupport";
import { space, useColors } from "@/theme";

const WEEKDAYS = ["ראשון", "שני", "שלישי", "רביעי", "חמישי", "שישי", "שבת"];
function dayLabel(offset: number): string {
  if (offset === 1) return "מחר";
  const d = new Date(Date.now() + offset * 86_400_000);
  return `יום ${WEEKDAYS[d.getDay()]}`;
}

export default function ResultsScreen() {
  const c = useColors();
  const insets = useSafeAreaInsets();
  const { quote, settings, setDeliveryOffset, deliveryDay, address, coverage } = useApp();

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
    <View style={{ flex: 1 }}>
    <ScrollView contentContainerStyle={{ padding: space.l, paddingBottom: 90 + insets.bottom, gap: space.m }}>
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: space.s }}>
        {[1, 2, 3, 4, 5, 6].map((d) => {
          const on = (settings.deliveryOffset ?? 1) === d;
          return (
            <Pressable
              key={d}
              accessibilityRole="button"
              accessibilityState={{ selected: on }}
              onPress={() => setDeliveryOffset(d)}
              style={{ paddingHorizontal: space.m, height: 32, borderRadius: 16, justifyContent: "center", backgroundColor: on ? c.tint : c.bgSurface }}
            >
              <T variant="subheadline" color={on ? "#fff" : c.textPrimary}>
                {dayLabel(d)}
              </T>
            </Pressable>
          );
        })}
      </View>
      {(() => {
        // COV-3: chains not checked for this address stay in, marked; one tap to check them.
        const unchecked = quote.stores.filter((st) => coverageOf(coverage, st.chainId, address).status === "unknown");
        if (!unchecked.length) return null;
        return (
          <Pressable accessibilityRole="button" onPress={() => router.push(address ? "/coverage" : "/address")}>
            <Banner tone="warning">
              {address
                ? `לא נבדק אם ${unchecked.map((st) => st.name).join(", ")} מגיעות לכתובת שלך. לבדיקה ←`
                : "אין עדיין כתובת למשלוח, אז לא נבדק אילו רשתות מגיעות אליך. להגדרה ←"}
            </Banner>
          </Pressable>
        );
      })()}
      <T variant="footnote" color={c.textSecondary}>
        {quote.itemCount} פריטים · מחירים ומבצעים ליום המשלוח ({deliveryDay.split("-").reverse().slice(0, 2).join(".")})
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
          {w.promoSaving > 0 && (
            <T variant="footnote" color={c.savings}>
              כולל מבצעים: חיסכון של {formatILS(w.promoSaving)}
            </T>
          )}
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

      <FreshSplitCard />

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
                      (hoursOld(s.updatedAt) ?? 0) > config.staleHours ? `מחירים ישנים (${formatAge(s.updatedAt)})` : "",
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                  </T>
                </View>
                <View style={{ alignItems: "flex-end" }}>
                  <T ltr>{formatILS(s.total)}</T>
                  <T variant="subheadline" color={c.textSecondary} ltr>
                    {s.total - w.total >= 0 ? "+" : "−"}
                    {formatILS(Math.abs(s.total - w.total))}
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
          <>
            {canFill(w.chainId) ? (
              <PrimaryButton title={`מילוי עגלה ב${w.name}`} onPress={() => router.push(`/fill?chain=${w.chainId}`)} />
            ) : (
              <Banner tone="warning">{noFillText(w.name)}</Banner>
            )}
            {quote.split &&
              quote.split.parts.map((p) =>
                canFill(p.chainId) ? (
                  <TextButton key={p.chainId} title={`מילוי החלק של ${p.name} בפיצול`} onPress={() => router.push(`/fill?chain=${p.chainId}&part=1`)} />
                ) : (
                  <T key={p.chainId} variant="footnote" color={c.textSecondary}>
                    {noFillText(p.name)}
                  </T>
                ),
              )}
          </>
        ) : (
          <T variant="footnote" color={c.textSecondary} style={{ textAlign: "center" }}>
            מילוי העגלה באתר יגיע אחרי שבדיקת הסוכן באנדרואיד תעבור.
          </T>
        )}
      </View>
    </ScrollView>
    <BotButton screen="results" />
    </View>
  );
}

export { ErrorBoundary } from "@/components/ScreenError";
