import { RUNTIME } from "./runtime.ts";
import { SHUFERSAL } from "./shufersal.ts";
import { RAMI_LEVY, RAMI_LEVY_HOOK } from "./ramiLevy.ts";

export const SITE_SCRIPTS_VERSION = "1";

/** Runs before the site's own code on every page load (in addition to the click guard). */
export function preloadFor(chainId: string): string {
  return chainId === "rami-levy" ? RAMI_LEVY_HOOK : "true;";
}

/** Injected after the page loads: the shared runtime plus the chain adapter. */
export function adapterFor(chainId: string): string | null {
  if (chainId === "shufersal") return RUNTIME + "\n" + SHUFERSAL;
  if (chainId === "rami-levy") return RUNTIME + "\n" + RAMI_LEVY;
  return null;
}

/** Where cart fill starts for each chain. */
export const fillStartUrl: Record<string, string> = {
  shufersal: "https://www.shufersal.co.il/online/he/",
  "rami-levy": "https://www.rami-levy.co.il/he",
};

export const SUPPORTED_FILL_CHAINS = Object.keys(fillStartUrl);
