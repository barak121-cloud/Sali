// What a screen shows when it fails to draw: never a blank or frozen app. Exported as
// ErrorBoundary from every route file, so only the failing screen is replaced.
import React, { useEffect, useState } from "react";
import { ScrollView, View } from "react-native";
import { router, type ErrorBoundaryProps } from "expo-router";
import * as Clipboard from "expo-clipboard";
import { PrimaryButton, T, TextButton } from "@/components/ui";
import { formatLog, logProblem, readLog } from "@/diag/errorLog";
import { space, useColors } from "@/theme";

export function ScreenError({ error, retry, root = false }: ErrorBoundaryProps & { root?: boolean }) {
  const c = useColors();
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    logProblem(root ? "אפליקציה" : "מסך", error);
  }, [error, root]);
  return (
    <ScrollView contentContainerStyle={{ flexGrow: 1, justifyContent: "center", padding: space.xl, gap: space.m, backgroundColor: c.bgGrouped }}>
      <T variant="title3">משהו השתבש במסך הזה</T>
      <T color={c.textSecondary}>הסל וההגדרות שמורים. אפשר לחזור לסל או לנסות שוב.</T>
      <PrimaryButton
        title="חזרה לסל"
        onPress={async () => {
          if (root) {
            // The navigator itself is being redrawn: wait for it before moving.
            await retry();
            router.replace("/");
          } else {
            router.replace("/");
          }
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

export { ScreenError as ErrorBoundary };
