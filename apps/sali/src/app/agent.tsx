import React from "react";
import { useLocalSearchParams } from "expo-router";
import AgentTest from "@/agent/AgentTest";

export default function AgentScreen() {
  const { chain } = useLocalSearchParams<{ chain?: string }>();
  return <AgentTest chainId={chain} />;
}
