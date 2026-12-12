// Web (iPhone) build: the agent runs in Safari through the Apple Shortcut, which comes after
// the Android test passes (M0 spike e).
import React from "react";
import { View } from "react-native";
import { Banner } from "@/components/ui";
import { space } from "@/theme";

export default function AgentTest(_: { chainId?: string }) {
  return (
    <View style={{ padding: space.l }}>
      <Banner tone="warning">באייפון, מילוי העגלה יעבוד דרך Safari וקיצור הדרך של סלי. הוא נבנה אחרי שבדיקת הסוכן באנדרואיד עוברת.</Banner>
    </View>
  );
}
