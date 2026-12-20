// COV-3: which chains deliver to the saved address. Hazi Hinam is checked by itself from its
// published settlements list (city only, nothing sent). For the others, until each site is checked automatically,
// the user confirms once per chain; the answers stay on this phone and expire after 30 days
// or when the address changes.
import React from "react";
import { Linking, ScrollView, View } from "react-native";
import { Stack, router } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { chainNames, coverageHelp, coverageLabel, coverageOf, formatAddress } from "@sali/core";
import { useApp } from "@/state/AppState";
import { Card, PrimaryButton, Separator, T, TextButton } from "@/components/ui";
import { space, useColors } from "@/theme";

export default function CoverageScreen() {
  const c = useColors();
  const insets = useSafeAreaInsets();
  const { address, coverage, setChainCoverage, feeds } = useApp();
  const chains = [...new Set([...feeds.map((f) => f.chainId), ...Object.keys(coverageHelp)])].filter((id) => chainNames[id]);

  if (!address) {
    return (
      <View style={{ padding: space.l, gap: space.m }}>
        <Stack.Screen options={{ title: "משלוח לכתובת שלי" }} />
        <T>קודם מגדירים כתובת למשלוח.</T>
        <PrimaryButton title="הגדרת כתובת" onPress={() => router.replace("/address")} />
      </View>
    );
  }
  return (
    <ScrollView contentContainerStyle={{ padding: space.l, gap: space.m, paddingBottom: 60 + insets.bottom }}>
      <Stack.Screen options={{ title: "משלוח לכתובת שלי" }} />
      <T variant="subheadline" color={c.textSecondary}>
        לכתובת {formatAddress(address)}. רשת שמסומנת "לא מגיע" לא נכללת בהשוואה. "לא נבדק" נשאר בהשוואה עם סימון. את הבדיקה עושים באתר של הרשת, פעם אחת; היא נשמרת בטלפון ל-30 יום.
      </T>
      <Card>
        {chains.map((id, i) => {
          const cov = coverageOf(coverage, id, address);
          const help = coverageHelp[id];
          return (
            <View key={id}>
              {i > 0 && <Separator />}
              <View style={{ padding: space.l, gap: space.xs }}>
                <View style={{ flexDirection: "row", alignItems: "center" }}>
                  <T variant="headline" style={{ flex: 1 }}>
                    {chainNames[id]}
                  </T>
                  <T color={cov.status === "yes" ? c.savings : cov.status === "no" ? c.critical : c.warning}>{coverageLabel(cov)}</T>
                </View>
                {help && (
                  <T variant="footnote" color={c.textSecondary}>
                    {help.how}
                  </T>
                )}
                <View style={{ flexDirection: "row", gap: space.l, flexWrap: "wrap" }}>
                  {help && <TextButton title="בדיקה באתר" onPress={() => void Linking.openURL(help.url)} />}
                  <TextButton title="מגיע" color={cov.status === "yes" ? c.tint : c.textSecondary} onPress={() => setChainCoverage(id, "yes")} />
                  <TextButton title="לא מגיע" color={cov.status === "no" ? c.critical : c.textSecondary} onPress={() => setChainCoverage(id, "no")} />
                  {cov.status !== "unknown" && <TextButton title="ניקוי" color={c.textSecondary} onPress={() => setChainCoverage(id, "unknown")} />}
                </View>
              </View>
            </View>
          );
        })}
      </Card>
    </ScrollView>
  );
}

export { ErrorBoundary } from "@/components/ScreenError";
