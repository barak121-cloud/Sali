import React from "react";
import { Stack, useLocalSearchParams } from "expo-router";
import { chainNames } from "@sali/core";
import CartFill from "@/agent/CartFill";
import { KeyboardScreen } from "@/components/KeyboardScreen";

export default function FillScreen() {
  const { chain, part, save, only } = useLocalSearchParams<{ chain: string; part?: string; save?: string; only?: string }>();
  const chainId = chain ?? "shufersal";
  return (
    <KeyboardScreen>
      <Stack.Screen options={{ title: `מילוי עגלה · ${chainNames[chainId] ?? chainId}` }} />
      <CartFill chainId={chainId} splitPart={part === "1"} saveOnly={save === "1"} deliveryOnly={only === "delivery"} />
    </KeyboardScreen>
  );
}

export { ErrorBoundary } from "@/components/ScreenError";
