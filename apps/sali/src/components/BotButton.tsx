// BOT-1: a round floating button that opens the assistant. Sits above the bottom bar.
import React from "react";
import { Pressable } from "react-native";
import { router } from "expo-router";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { MessageCircle } from "lucide-react-native";
import { useColors } from "@/theme";

export function BotButton({ screen, raised = 0 }: { screen: "basket" | "results"; raised?: number }) {
  const c = useColors();
  const insets = useSafeAreaInsets();
  return (
    <Pressable
      accessibilityLabel="העוזר של סלי"
      onPress={() => router.push(`/chat?from=${screen}`)}
      style={{
        position: "absolute",
        left: 16,
        bottom: insets.bottom + 16 + raised,
        width: 52,
        height: 52,
        borderRadius: 26,
        backgroundColor: c.tint,
        alignItems: "center",
        justifyContent: "center",
        elevation: 4,
        shadowColor: "#000",
        shadowOpacity: 0.2,
        shadowRadius: 6,
        shadowOffset: { width: 0, height: 2 },
      }}
    >
      <MessageCircle size={24} color="#fff" />
    </Pressable>
  );
}
