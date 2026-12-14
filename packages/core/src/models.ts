// v0.1 subset of the data model in docs/05. Personal data stays on the phone.

export type ItemMode = "exact" | "any";

export interface BasketItem {
  id: string;
  /** Barcode, or a chain's internal code for produce (then `codeChain` is set). */
  code: string;
  codeChain?: string;
  name: string;
  maker?: string;
  /** Product type for "no brand preference" (mode "any"); see catalog.ts. */
  sig?: string;
  /** Weekly quantity. 0 = not this week (BAS-2). */
  qty: number;
  mode: ItemMode;
  addedAt: number;
  /** Bought in person at the nearby supermarket (fresh, or to see its quality); unset = the
   * default from freshByDefault(). Delivery gets the rest (split basket, 2026-12-14). */
  inStore?: boolean;
}

export interface ChainTerms {
  deliveryFee: number;
  minOrder: number;
}

export interface Settings {
  terms: Record<string, ChainTerms>;
  /** Chains the user wants compared. */
  enabledChains: string[];
  /** QUO-3: club promotions count only where the user is a member. */
  clubs: Record<string, boolean>;
  /** Delivery day as days from today (1 = tomorrow). Promotions are checked for that day. */
  deliveryOffset: number;
}

/** One product in a store's price feed. */
export interface FeedItem {
  code: string;
  name: string;
  price: number;
  qty: number | null;
  unit: string;
  maker: string;
  weighted: boolean;
}

export interface StoreFeed {
  chainId: string;
  storeId: string;
  updatedAt: string;
  items: Map<string, FeedItem>;
  promos: import("./promo.ts").FeedPromo[];
}

export interface FeedIndexStore {
  chainId: string;
  chain: string;
  storeId: string;
  storeName?: string;
  ok: boolean;
  items?: number;
  updatedAt?: string;
  error?: string;
}

export interface FeedIndex {
  v: number;
  generatedAt: string;
  stores: FeedIndexStore[];
}
