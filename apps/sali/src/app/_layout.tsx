import React, { useEffect } from "react";
import { I18nManager, Platform } from "react-native";
import { Stack, type ErrorBoundaryProps } from "expo-router";
import { StatusBar } from "expo-status-bar";
import { SafeAreaProvider } from "react-native-safe-area-context";
import { AppStateProvider } from "@/state/AppState";
import { useColors } from "@/theme";
import { installDiagnostics } from "@/diag/errorLog";
import { ScreenError } from "@/components/ScreenError";

installDiagnostics();

/** Last resort, when the app around the screens fails (each screen has its own boundary). */
export function ErrorBoundary(props: ErrorBoundaryProps) {
  return <ScreenError {...props} root />;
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
