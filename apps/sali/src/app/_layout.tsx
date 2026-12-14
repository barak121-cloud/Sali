import React, { useEffect, useState } from "react";
import { I18nManager, Platform, ScrollView, View } from "react-native";
import { Stack, router, type ErrorBoundaryProps } from "expo-router";
import * as Clipboard from "expo-clipboard";
import { StatusBar } from "expo-status-bar";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { AppStateProvider } from "@/state/AppState";
import { space, useColors } from "@/theme";
import { PrimaryButton, T, TextButton } from "@/components/ui";
import { formatLog, installDiagnostics, logProblem, readLog } from "@/diag/errorLog";

installDiagnostics();

/** Any screen that fails to draw shows this instead of a blank or frozen app. */
export function ErrorBoundary({ error, retry }: ErrorBoundaryProps) {
  const c = useColors();
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    logProblem("מסך", error);
  }, [error]);
  return (
    <ScrollView contentContainerStyle={{ flexGrow: 1, justifyContent: "center", padding: space.xl, gap: space.m, backgroundColor: c.bgGrouped }}>
      <T variant="title3">משהו השתבש במסך הזה</T>
      <T color={c.textSecondary}>הסל וההגדרות שמורים. אפשר לחזור לסל או לנסות שוב.</T>
      <PrimaryButton
        title="חזרה לסל"
        onPress={() => {
          void retry();
          router.replace("/");
        }}
      />
      <View style={{ flexDirection: "row", gap: space.l }}>
        <TextButton title="ניסיון חוזר" onPress={() => void retry()} />
        <TextButton
          title={copied ? "הועתק" : "העתקת פרטי התקלה"}
          onPress={() =>
            void readLog().then(async (l) => {
              await Clipboard.setStringAsync(formatLog(l.slice(-20)));
              setCopied(true);
            })
          }
        />
      </View>
    </ScrollView>
  );
}

if (Platform.OS !== "web" && !I18nManager.isRTL) {
  // The config plugin forces RTL in the build; this covers the first launch.
  I18nManager.allowRTL(true);
  I18nManager.forceRTL(true);
}

export default function RootLayout() {
  const c = useColors();
  useEffect(() => {
    if (Platform.OS === "web" && typeof document !== "undefined") {
      document.documentElement.lang = "he";
      document.documentElement.dir = "rtl";
      document.title = "סלי";
    }
  }, []);
  return (
    <SafeAreaProvider>
      <AppStateProvider>
        <StatusBar style="auto" />
        <Stack
          screenOptions={{
            headerStyle: { backgroundColor: c.bgGrouped },
            headerShadowVisible: false,
            headerTintColor: c.tint,
            headerTitleStyle: { color: c.textPrimary },
            contentStyle: { backgroundColor: c.bgGrouped },
            headerBackButtonDisplayMode: "minimal",
          }}
        >
          <Stack.Screen name="index" options={{ title: "הסל", headerLargeTitle: true }} />
          <Stack.Screen name="add" options={{ title: "הוספת פריט", presentation: "modal" }} />
          <Stack.Screen name="results" options={{ title: "השוואה" }} />
          <Stack.Screen name="store/[chainId]" options={{ title: "פירוט" }} />
          <Stack.Screen name="settings" options={{ title: "הגדרות" }} />
          <Stack.Screen name="agent" options={{ title: "בדיקת סוכן" }} />
          <Stack.Screen name="fill" options={{ title: "מילוי עגלה" }} />
          <Stack.Screen name="paste" options={{ title: "הדבקת רשימה" }} />
          <Stack.Screen name="chat" options={{ title: "העוזר של סלי", presentation: "modal" }} />
          <Stack.Screen name="address" options={{ title: "כתובת למשלוח" }} />
          <Stack.Screen name="coverage" options={{ title: "משלוח לכתובת שלי" }} />
          <Stack.Screen name="my-store" options={{ title: "הסופר הקרוב" }} />
        </Stack>
      </AppStateProvider>
    </SafeAreaProvider>
  );
}
