// iPhone web app: the browser cannot turn a GPS point into a street without a paid map key,
// so the address is typed by hand there.
import type { LocateResult } from "./locate.native";
export type { LocateResult } from "./locate.native";

export const canLocate = false;
export async function locateAddress(): Promise<LocateResult> {
  return { ok: false, reason: "unsupported" };
}

export function locateErrorText(_: Extract<LocateResult, { ok: false }>): string {
  return "באפליקציית האינטרנט מקלידים את הכתובת.";
}

export async function geocodePlace(_: string): Promise<{ lat: number; lon: number } | null> {
  return null;
}
