import React from "react";
import { Stack, useLocalSearchParams } from "expo-router";
import { chainNames } from "@sali/core";
import CartFill from "@/agent/CartFill";

export default function FillScreen() {
  const { chain } = useLocalSearchParams<{ chain: string }>();
  const chainId = chain ?? "shufersal";
  return (
    <>
      <Stack.Screen options={{ title: `מילוי עגלה · ${chainNames[chainId] ?? chainId}` }} />
      <CartFill chainId={chainId} />
    </>
  );
}
