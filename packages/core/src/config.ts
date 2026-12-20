// Every threshold in one place (CLAUDE.md rule 11). Defaults from docs/02.
export const config = {
  /** QUO-7: a store below this coverage cannot win as a single store. */
  minCoverage: 0.9,
  /** QUO-8: a gap smaller than this is a tie. */
  tieGap: 5,
  /** QUO-9: a split is offered only if it saves more than this, after both fees. */
  splitMinSaving: 40,
  /** Feed older than this shows a warning next to the store. */
  staleHours: 6,
  /** CRT-6: predicted vs cart tolerance. */
  cartTolerancePct: 0.03,
  cartToleranceIls: 10,
  /** Search: results shown. */
  searchLimit: 40,
  /** Android: on opening the app, collect the phone-collected chains again when older than this. */
  autoCollectHours: 6,
} as const;

/** Delivery terms per chain. Editable in Settings; these are starting values. */
export const defaultChainTerms: Record<string, { deliveryFee: number; minOrder: number }> = {
  // Reported delivery fee 35.90 for both chains (Maariv / Walla, 2026). Minimum order: check on the site.
  "rami-levy": { deliveryFee: 35.9, minOrder: 250 },
  shufersal: { deliveryFee: 35.9, minOrder: 250 },
  // Collected by the Android phone in Israel. Starting values: check on each site.
  victory: { deliveryFee: 35.9, minOrder: 250 },
  // Carrefour's own cart for Lod showed a 35.90 delivery line (checked in Chrome, 2026-12-20).
  carrefour: { deliveryFee: 35.9, minOrder: 250 },
  "hazi-hinam": { deliveryFee: 35.9, minOrder: 250 },
};

export const chainNames: Record<string, string> = {
  "rami-levy": "רמי לוי",
  shufersal: "שופרסל",
  victory: "ויקטורי",
  carrefour: "קרפור",
  "hazi-hinam": "חצי חינם",
};

export const chainSites: Record<string, string> = {
  "rami-levy": "https://www.rami-levy.co.il/he",
  shufersal: "https://www.shufersal.co.il/online/he/",
  carrefour: "https://www.carrefour.co.il/",
  victory: "https://www.victoryonline.co.il/",
};
