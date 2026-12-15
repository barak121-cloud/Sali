import React from "react";
import { useLocalSearchParams } from "expo-router";
import AgentTest from "@/agent/AgentTest";
import { T } from "@/components/ui";

// Spike screen from M0. Only in development builds: in the installed app it is not reachable,
// not even by a sali://agent link.
export default function AgentScreen() {
  const { chain } = useLocalSearchParams<{ chain?: string }>();
  if (!__DEV__) return <T style={{ padding: 24 }}>המסך הזה קיים רק בגרסת פיתוח.</T>;
  return <AgentTest chainId={chain} />;
}

export { ErrorBoundary } from "@/components/ScreenError";
