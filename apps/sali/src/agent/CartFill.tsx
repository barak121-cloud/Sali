// iPhone web app: cart fill runs through Safari and the Apple Shortcut (next stage).
import React from "react";
import { View } from "react-native";
import { Banner } from "@/components/ui";
import { space } from "@/theme";

export default function CartFill(_: { chainId: string; splitPart?: boolean; saveOnly?: boolean; deliveryOnly?: boolean }) {
  return (
    <View style={{ padding: space.l }}>
      <Banner tone="warning">באייפון, מילוי העגלה יעבוד דרך Safari וקיצור הדרך של סלי. בינתיים הוא זמין באנדרואיד.</Banner>
    </View>
  );
}
