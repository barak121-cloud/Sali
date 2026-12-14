// The delivery address. It lives only on the phone (CLAUDE.md rule 2). It leaves the phone only
// when the user asks: the phone's own location service turns GPS into a street ("המיקום שלי"),
// and the navigation app shows it on a map ("בדיקה במפה"). Never sent to the bot or the proxy.

export interface DeliveryAddress {
  city: string;
  street: string;
  number: string;
  entrance?: string;
  floor?: string;
  apartment?: string;
  /** Set only from GPS; cleared when city, street or number are edited by hand. */
  lat?: number;
  lon?: number;
  source: "gps" | "manual";
  /** When the user confirmed the pin in a navigation app. */
  confirmedAt?: number;
}

export const emptyAddress: DeliveryAddress = { city: "", street: "", number: "", source: "manual" };

const clean = (s: string | null | undefined) => (s ?? "").replace(/\s+/g, " ").trim();

/** "הרצל 5, לוד" (with details: "הרצל 5, כניסה ב, קומה 2, דירה 7, לוד"). */
export function formatAddress(a: DeliveryAddress, withDetails = false): string {
  const line = [clean(a.street), clean(a.number)].filter(Boolean).join(" ");
  const parts = [line];
  if (withDetails) {
    if (clean(a.entrance)) parts.push(`כניסה ${clean(a.entrance)}`);
    if (clean(a.floor)) parts.push(`קומה ${clean(a.floor)}`);
    if (clean(a.apartment)) parts.push(`דירה ${clean(a.apartment)}`);
  }
  parts.push(clean(a.city));
  return parts.filter(Boolean).join(", ");
}

/** What is missing, in Hebrew, or null when the address can be saved. */
export function addressProblem(a: DeliveryAddress): string | null {
  if (!clean(a.city)) return "חסרה עיר";
  if (!clean(a.street)) return "חסר רחוב";
  if (!/\d/.test(clean(a.number))) return "חסר מספר בית";
  if (clean(a.number).length > 8) return "מספר הבית ארוך מדי";
  return null;
}

/** Links that open the address in Waze or Google Maps, so the user can check the pin.
 * The written address is sent (not the GPS point): that is what the stores will get. */
export function navLinks(a: DeliveryAddress): { waze: string; google: string } {
  const q = encodeURIComponent(`${formatAddress(a)}, ישראל`);
  return {
    waze: `https://waze.com/ul?q=${q}&navigate=no`,
    google: `https://www.google.com/maps/search/?api=1&query=${q}`,
  };
}

/** Fields of the phone's reverse-geocode result (expo-location LocationGeocodedAddress). */
export interface GeocodedLike {
  street?: string | null;
  streetNumber?: string | null;
  name?: string | null;
  city?: string | null;
  subregion?: string | null;
  district?: string | null;
}

/** Street, number and city from the phone's geocoder. Android often leaves `city` empty in
 * Israel and puts the street with its number in `name` ("הרצל 5"). */
export function addressFromGeocode(g: GeocodedLike): Pick<DeliveryAddress, "city" | "street" | "number"> {
  let street = clean(g.street);
  let number = clean(g.streetNumber);
  const name = clean(g.name);
  if (!street && name) {
    const m = name.match(/^(.*\D)\s+(\d+[א-תA-Za-z]?)$/);
    if (m) {
      street = m[1].trim();
      number = number || m[2];
    } else if (!/^\d+$/.test(name)) street = name;
  }
  if (!number && name && street && name.startsWith(street)) number = clean(name.slice(street.length)).match(/^\d+[א-תA-Za-z]?/)?.[0] ?? "";
  const city = clean(g.city) || clean(g.subregion) || clean(g.district);
  return { city, street, number };
}

/** Keep the GPS point only while city, street and number still match what GPS gave. */
export function editAddress(prev: DeliveryAddress, patch: Partial<DeliveryAddress>): DeliveryAddress {
  const next = { ...prev, ...patch, confirmedAt: undefined };
  const moved = (["city", "street", "number"] as const).some((k) => k in patch && clean(patch[k]) !== clean(prev[k]));
  if (moved) {
    delete next.lat;
    delete next.lon;
    next.source = "manual";
  }
  return next;
}

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Cut the saved address out of text that goes to the AI, if the user typed it there anyway
 * (rule 5): the street with or without its number, then the house number next to it. */
export function scrubAddressText(text: string, a: DeliveryAddress | null): string {
  if (!a) return text;
  let out = text;
  const street = clean(a.street);
  const number = clean(a.number);
  if (street.length >= 2) {
    const re = new RegExp(`(רחוב\\s+|רח'\\s*)?${escapeRe(street)}(\\s*,?\\s*${number ? escapeRe(number) : "\\d+[א-ת]?"})?`, "g");
    out = out.replace(re, "[כתובת]");
  }
  return out.replace(/\[כתובת\](\s*,?\s*\[כתובת\])+/g, "[כתובת]");
}
