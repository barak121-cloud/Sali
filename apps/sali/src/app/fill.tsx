import React from "react";
import { Stack, useLocalSearchParams } from "expo-router";
import { chainNames } from "@sali/core";
import CartFill from "@/agent/CartFill";

export default function FillScreen() {
  const { chain, part } = useLocalSearchParams<{ chain: string; part?: string }>();
  const chainId = chain ?? "shufersal";
  return (
    <>
      <Stack.Screen options={{ title: `מילוי עגלה · ${chainNames[chainId] ?? chainId}` }} />
      <CartFill chainId={chainId} splitPart={part === "1"} />
    </>
  );
}
