// iPhone web app: Safari cannot download these files (no CORS, blocked outside Israel). The
// Android app collects them and uploads them through the proxy; the web app reads them there.
import type { FeedIndexStore } from "@sali/core";

export const PROXY_BASE = "https://sali.barak121.workers.dev";
export interface CollectResult extends FeedIndexStore {
  promos?: number;
  uploaded?: boolean | string;
  candidates?: string[];
}
export const COLLECT_CHAINS: Record<string, { name: string }> = {
  victory: { name: "ויקטורי" },
  carrefour: { name: "קרפור" },
  "hazi-hinam": { name: "חצי חינם" },
};
export const collectorAvailable = false;
export async function collectChain(chainId: string, _log: (s: string) => void): Promise<{ result: CollectResult; feedJson?: string; branches?: import("@sali/core").Branch[] }> {
  return { result: { chainId, chain: COLLECT_CHAINS[chainId]?.name ?? chainId, storeId: "", ok: false, error: "android-only" } };
}
export async function uploadFeed(_chainId: string, _feedJson: string, _result: CollectResult, _code: string): Promise<string | true> {
  return "android-only";
}

export function stopCollection(): void {}
export function resetStop(): void {}
