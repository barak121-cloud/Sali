import React from "react";
import { Stack, useLocalSearchParams } from "expo-router";
import { chainNames } from "@sali/core";
import CartFill from "@/agent/CartFill";

export default function FillScreen() {
  const { chain, part, save } = useLocalSearchParams<{ chain: string; part?: string; save?: string }>();
  const chainId = chain ?? "shufersal";
  return (
    <>
      <Stack.Screen options={{ title: `מילוי עגלה · ${chainNames[chainId] ?? chainId}` }} />
      <CartFill chainId={chainId} splitPart={part === "1"} saveOnly={save === "1"} />
    </>
  );
}
