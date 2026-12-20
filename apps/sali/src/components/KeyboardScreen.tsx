// A screen that moves its content above the keyboard. On Android the app draws edge to edge
// (Expo SDK 58), so the system no longer resizes the window for the keyboard: without this,
// the keyboard covers text boxes at the bottom of the screen (reported in the chat, 2026-12-20).
import React from "react";
import { KeyboardAvoidingView, type StyleProp, type ViewStyle } from "react-native";
import { useHeaderHeight } from "expo-router/react-navigation";

export function KeyboardScreen({ children, style }: { children: React.ReactNode; style?: StyleProp<ViewStyle> }) {
  const header = useHeaderHeight();
  return (
    <KeyboardAvoidingView style={[{ flex: 1 }, style]} behavior="padding" keyboardVerticalOffset={header}>
      {children}
    </KeyboardAvoidingView>
  );
}
