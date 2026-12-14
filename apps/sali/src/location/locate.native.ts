// "המיקום שלי": one foreground reading, only when the user taps. No background location.
// The phone's own location service (Android Geocoder) turns the point into a street; nothing
// goes through Sali's servers, and the point is never sent to the bot.
import * as Location from "expo-location";
import { addressFromGeocode, type DeliveryAddress } from "@sali/core";

export type LocateResult =
  | { ok: true; address: Pick<DeliveryAddress, "city" | "street" | "number" | "lat" | "lon">; approximate?: boolean }
  | { ok: false; reason: "denied" | "denied-forever" | "services-off" | "no-fix" | "no-address" | "unsupported" | "error"; detail?: string };

export const canLocate = true;

function withTimeout<T>(p: Promise<T>, ms: number): Promise<T | null> {
  return Promise.race([p, new Promise<null>((r) => setTimeout(() => r(null), ms))]);
}

export async function locateAddress(): Promise<LocateResult> {
  try {
    const perm = await Location.requestForegroundPermissionsAsync();
    if (perm.status !== "granted") return { ok: false, reason: perm.canAskAgain ? "denied" : "denied-forever" };
    if (!(await Location.hasServicesEnabledAsync())) return { ok: false, reason: "services-off" };
    // Android 12+: "approximate" still counts as granted, but it can be off by a street or more.
    const approximate = perm.android?.accuracy === "coarse";
    let pos = await withTimeout(Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.High }), 15000);
    if (!pos) pos = await Location.getLastKnownPositionAsync({ maxAge: 10 * 60_000, requiredAccuracy: 200 });
    if (!pos) return { ok: false, reason: "no-fix" };
    const { latitude, longitude } = pos.coords;
    const found = await Location.reverseGeocodeAsync({ latitude, longitude });
    const a = found[0] ? addressFromGeocode(found[0]) : null;
    if (!a || (!a.street && !a.city)) return { ok: false, reason: "no-address" };
    return { ok: true, approximate, address: { ...a, lat: Math.round(latitude * 1e5) / 1e5, lon: Math.round(longitude * 1e5) / 1e5 } };
  } catch (e) {
    return { ok: false, reason: "error", detail: e instanceof Error ? e.message.slice(0, 80) : String(e) };
  }
}

export function locateErrorText(r: Extract<LocateResult, { ok: false }>): string {
  switch (r.reason) {
    case "denied":
      return "לא ניתנה הרשאת מיקום. אפשר ללחוץ שוב ולאשר, או להקליד את הכתובת.";
    case "denied-forever":
      return "הרשאת המיקום חסומה. אפשר לאפשר אותה בהגדרות הטלפון, או להקליד את הכתובת.";
    case "services-off":
      return "המיקום (GPS) כבוי בטלפון. הדליקו אותו ונסו שוב, או הקלידו את הכתובת.";
    case "no-fix":
      return "לא התקבל מיקום. נסו ליד חלון או בחוץ, או הקלידו את הכתובת.";
    case "no-address":
      return "התקבל מיקום אבל לא נמצאה כתובת. הקלידו אותה.";
    case "unsupported":
      return "באפליקציית האינטרנט מקלידים את הכתובת.";
    default:
      return `לא הצלחתי לקרוא מיקום${r.detail ? ` (${r.detail})` : ""}. הקלידו את הכתובת.`;
  }
}

/** A public place (a branch address) to a point, with the phone's geocoder. Null when unknown. */
export async function geocodePlace(text: string): Promise<{ lat: number; lon: number } | null> {
  try {
    const r = await Location.geocodeAsync(text);
    return r[0] ? { lat: r[0].latitude, lon: r[0].longitude } : null;
  } catch {
    return null;
  }
}
