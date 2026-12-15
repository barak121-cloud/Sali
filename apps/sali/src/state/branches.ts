// Branch lists for "הסופר הקרוב": Rami Levy and Shufersal from the public price feed, the other
// chains from what this phone collected. The chosen branch stays on the phone.
import { FEED_BASE_URL, physicalBranches, readJson, writeJson, type Branch } from "@sali/core";
import { kv } from "@/storage/kv";

export interface MyStore extends Branch {
  /** Distance from home when it was chosen, if known. */
  km?: number;
}

export const MY_STORE_KEY = "mystore.v1";
const SERVER_CHAINS = ["rami-levy", "shufersal"];

export async function saveCollectedBranches(chainId: string, branches: Branch[]): Promise<void> {
  if (branches.length) await writeJson(kv, `branches.${chainId}`, branches);
}

/** Every known physical branch (cached for a week; the lists rarely change). */
export async function loadBranches(): Promise<Branch[]> {
  const out: Branch[] = [];
  for (const chainId of SERVER_CHAINS) {
    const cached = await readJson<{ at: number; list: Branch[] } | null>(kv, `branches.${chainId}.server`, null);
    if (cached && Date.now() - cached.at < 7 * 86400_000) {
      out.push(...cached.list);
      continue;
    }
    try {
      const ctl = new AbortController();
      const t = setTimeout(() => ctl.abort(), 30_000);
      let raw: unknown;
      try {
        const r = await fetch(`${FEED_BASE_URL}/stores-${chainId}.json`, { signal: ctl.signal });
        if (!r.ok) throw new Error(String(r.status));
        raw = await r.json();
      } finally {
        clearTimeout(t);
      }
      const list = Array.isArray(raw) ? physicalBranches(chainId, raw as Record<string, string>[]) : [];
      await writeJson(kv, `branches.${chainId}.server`, { at: Date.now(), list });
      out.push(...list);
    } catch {
      if (cached) out.push(...cached.list);
    }
  }
  for (const chainId of ["victory", "carrefour", "hazi-hinam"]) out.push(...(await readJson<Branch[]>(kv, `branches.${chainId}`, [])));
  return out;
}

export async function loadPlaceCache(): Promise<Record<string, { lat: number; lon: number } | null>> {
  return readJson(kv, "branches.places", {});
}
export async function savePlaceCache(c: Record<string, { lat: number; lon: number } | null>): Promise<void> {
  await writeJson(kv, "branches.places", c);
}
