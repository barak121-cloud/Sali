// Physical branches for the in-person part of the split basket ("הסופר הקרוב").
// Public data from the chains' Stores files. The user's chosen branch is kept on the phone.

export interface Branch {
  chainId: string;
  storeId: string;
  name: string;
  address: string;
  /** Settlement code from the Stores file (a number for most chains). */
  city: string;
  lat?: number;
  lon?: number;
}

/** Branches people walk into: store type 1 (physical) or 3 (both); online-only (2) is left out. */
export function physicalBranches(chainId: string, stores: Record<string, string>[]): Branch[] {
  return stores
    .filter((s) => s.storeid && (s.storetype ?? "1").trim() !== "2")
    .map((s) => ({
      chainId,
      storeId: String(s.storeid).trim(),
      name: (s.storename ?? "").replace(/\s+/g, " ").trim(),
      address: (s.address ?? "").replace(/\s+/g, " ").trim(),
      city: (s.city ?? "").trim(),
    }))
    .filter((b) => b.name);
}

const norm = (s: string) => s.replace(/["'׳״\-–,.()]/g, " ").replace(/\s+/g, " ").trim();

/** Branches in the user's city: the city name in the branch name or address; then every branch
 * sharing a settlement code with those (catches names without the city, e.g. a neighbourhood). */
export function branchesInCity(all: Branch[], cityName: string): Branch[] {
  const city = norm(cityName);
  if (!city) return [];
  const byText = all.filter((b) => ` ${norm(b.name)} ${norm(b.address)} `.includes(` ${city} `));
  const codes = new Map<string, number>();
  for (const b of byText) if (b.city && b.city !== "0") codes.set(b.city, (codes.get(b.city) ?? 0) + 1);
  // The code most of the matches share (a branch named after another city's street is ignored).
  const top = [...codes.entries()].sort((a, b) => b[1] - a[1])[0]?.[0];
  const out = new Map(byText.map((b) => [`${b.chainId}:${b.storeId}`, b]));
  if (top) for (const b of all) if (b.city === top) out.set(`${b.chainId}:${b.storeId}`, b);
  return [...out.values()];
}

/** Straight-line distance in km. */
export function distanceKm(a: { lat: number; lon: number }, b: { lat: number; lon: number }): number {
  const R = 6371;
  const dLat = ((b.lat - a.lat) * Math.PI) / 180;
  const dLon = ((b.lon - a.lon) * Math.PI) / 180;
  const x = Math.sin(dLat / 2) ** 2 + Math.cos((a.lat * Math.PI) / 180) * Math.cos((b.lat * Math.PI) / 180) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(x));
}

/** Text for the phone's geocoder: the branch address and name (the name usually holds the city). */
export const branchPlace = (b: Branch, cityName: string): string => [b.address, cityName || b.name].filter(Boolean).join(", ");
