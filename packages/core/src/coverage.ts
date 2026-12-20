// Which chains deliver to the saved address (COV-2, COV-3, COV-6, COV-8). Kept on the phone.
// A chain that was not checked stays in the comparison, marked "לא נבדק" (never dropped
// silently); a chain marked "לא מגיע" leaves the comparison.
import { formatAddress, type DeliveryAddress } from "./address.ts";

export type CoverageStatus = "yes" | "no" | "unknown";
/** How the answer was reached (COV-8): the site's own check level, or the user's confirmation. */
export type CoverageLevel = "address" | "street" | "city" | "area" | "user";

export interface ChainCoverage {
  status: CoverageStatus;
  level: CoverageLevel;
  checkedAt: number;
}

export interface CoverageState {
  /** The address the answers belong to; a different address means "not checked" again. */
  addressKey: string;
  chains: Record<string, ChainCoverage>;
}

export const COVERAGE_RECHECK_DAYS = 30;

/** Where the user can check by himself, per chain (COV-3), and how the site checks (COV-8). */
export const coverageHelp: Record<string, { url: string; how: string }> = {
  shufersal: { url: "https://www.shufersal.co.il/online/he/", how: "באתר: \"זמינות משלוחים\" – יישוב, רחוב ומספר." },
  "rami-levy": { url: "https://www.rami-levy.co.il/he", how: "באתר: סמל המשאית ← \"בחירת מועד למשלוח\" – יישוב ורחוב." },
  victory: { url: "https://www.victoryonline.co.il/", how: "באתר: \"לאן שולחים?\" – כתובת מלאה." },
  carrefour: { url: "https://www.carrefour.co.il/", how: "באתר: החלון \"ברוכים הבאים\" – עיר או יישוב בלבד." },
  "hazi-hinam": { url: "https://shop.hazi-hinam.co.il/", how: "סלי בודק לבד מול רשימת היישובים שהאתר מפרסם (רק העיר, בלי לשלוח אותה)." },
};

/** A short hash of the address (FNV-1a), so the saved answers never hold the address itself. */
export const addressKey = (a: DeliveryAddress | null): string => {
  if (!a) return "";
  const t = formatAddress(a);
  let h = 0x811c9dc5;
  for (let i = 0; i < t.length; i++) {
    h ^= t.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(36);
};

/** The coverage of one chain for this address; old or other-address answers count as unknown. */
export function coverageOf(state: CoverageState | null, chainId: string, a: DeliveryAddress | null, now = Date.now()): ChainCoverage {
  const none: ChainCoverage = { status: "unknown", level: "user", checkedAt: 0 };
  if (!state || !a || state.addressKey !== addressKey(a)) return none;
  const c = state.chains[chainId];
  if (!c) return none;
  if (now - c.checkedAt > COVERAGE_RECHECK_DAYS * 86400_000) return { ...c, status: "unknown" };
  return c;
}

export function setCoverage(state: CoverageState | null, a: DeliveryAddress, chainId: string, status: CoverageStatus, level: CoverageLevel, now = Date.now()): CoverageState {
  const key = addressKey(a);
  const chains = state && state.addressKey === key ? { ...state.chains } : {};
  if (status === "unknown") delete chains[chainId];
  else chains[chainId] = { status, level, checkedAt: now };
  return { addressKey: key, chains };
}

export const coverageLabel = (c: ChainCoverage): string =>
  c.status === "yes"
    ? c.level === "user" ? "מגיע (אישרת)" : c.level === "city" ? "מגיע לעיר" : "מגיע"
    : c.status === "no" ? (c.level === "city" ? "לא מגיע לעיר" : "לא מגיע") : "לא נבדק";

/** City names compared without quotes, hyphens, spaces or the "-יפו" style suffix ("תל אביב-יפו" = "תל אביב"). */
export const normalizeCity = (s: string): string =>
  String(s || "").replace(/["'״׳`]/g, "").replace(/[-–־]\s*יפו$/, "").replace(/[\s\-–־]+/g, "").trim();

/**
 * A chain that publishes its delivery settlements (Hazi Hinam: getCities, checked 2026-12-20):
 * the list comes to the phone and is compared here, so nothing about the user leaves the phone.
 * A list too short to be the real one gives no answer.
 */
export function coverageFromCityList(city: string, cities: string[]): CoverageStatus {
  if (!city || cities.length < 20) return "unknown";
  const want = normalizeCity(city);
  return cities.some((c) => normalizeCity(c) === want) ? "yes" : "no";
}

/** Chains whose delivery settlements list Sali reads by itself (no address sent). */
export const cityListSource: Record<string, string> = {
  "hazi-hinam": "https://shop.hazi-hinam.co.il/proxy/api/distribution/getCities",
};
