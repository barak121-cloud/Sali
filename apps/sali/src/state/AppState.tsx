import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import {
  KEYS,
  FEED_BASE_URL,
  buildSearchIndex,
  chainNames,
  defaultChainTerms,
  israelDay,
  parseStoreFeed,
  quoteBasket,
  readJson,
  writeJson,
  type BasketItem,
  type ChainTerms,
  type FeedIndex,
  type QuoteResult,
  type SearchHit,
  type Settings,
  type StoreFeed,
} from "@sali/core";
import { kv, requestPersistence } from "@/storage/kv";

type FeedStatus = "idle" | "loading" | "error";

interface AppState {
  ready: boolean;
  basket: BasketItem[];
  settings: Settings;
  feeds: StoreFeed[];
  feedIndex: FeedIndex | null;
  feedStatus: FeedStatus;
  feedError?: string;
  searchIndex: ReturnType<typeof buildSearchIndex>;
  quote: QuoteResult | null;
  addFromHit: (hit: SearchHit) => void;
  setQty: (id: string, qty: number) => void;
  removeItem: (id: string) => void;
  setTerms: (chainId: string, terms: ChainTerms) => void;
  setClub: (chainId: string, member: boolean) => void;
  setDeliveryOffset: (days: number) => void;
  deliveryDay: string;
  refreshFeeds: (force?: boolean) => Promise<void>;
}

const Ctx = createContext<AppState | null>(null);

const defaultSettings: Settings = {
  terms: { ...defaultChainTerms },
  enabledChains: Object.keys(defaultChainTerms),
  clubs: {},
  deliveryOffset: 1,
};

const REFRESH_AFTER_MS = 60 * 60 * 1000;

function newId(): string {
  return Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
}

export function AppStateProvider({ children }: { children: React.ReactNode }) {
  const [ready, setReady] = useState(false);
  const [basket, setBasket] = useState<BasketItem[]>([]);
  const [settings, setSettings] = useState<Settings>(defaultSettings);
  const [feeds, setFeeds] = useState<StoreFeed[]>([]);
  const [feedIndex, setFeedIndex] = useState<FeedIndex | null>(null);
  const [feedStatus, setFeedStatus] = useState<FeedStatus>("idle");
  const [feedError, setFeedError] = useState<string>();
  const loading = useRef(false);

  const refreshFeeds = useCallback(async (force = false) => {
    if (loading.current) return;
    loading.current = true;
    setFeedStatus("loading");
    setFeedError(undefined);
    try {
      const cachedIndex = await readJson<FeedIndex | null>(kv, KEYS.feedIndex, null);
      const res = await fetch(`${FEED_BASE_URL}/index.json`, { cache: "no-store" });
      if (!res.ok) throw new Error(`index ${res.status}`);
      const index = (await res.json()) as FeedIndex;
      const next: StoreFeed[] = [];
      for (const s of index.stores) {
        if (!s.updatedAt) continue;
        const cachedStore = cachedIndex?.stores.find((c) => c.chainId === s.chainId);
        let raw = force || cachedStore?.updatedAt !== s.updatedAt ? null : await kv.get(KEYS.feed(s.chainId));
        if (!raw) {
          const r = await fetch(`${FEED_BASE_URL}/${s.chainId}.json`);
          if (!r.ok) continue;
          raw = await r.text();
          await kv.set(KEYS.feed(s.chainId), raw);
        }
        next.push(parseStoreFeed(JSON.parse(raw)));
      }
      await writeJson(kv, KEYS.feedIndex, index);
      await kv.set("feed.checkedAt", String(Date.now()));
      setFeedIndex(index);
      if (next.length) setFeeds(next);
      setFeedStatus("idle");
    } catch (e) {
      setFeedStatus("error");
      setFeedError(e instanceof Error ? e.message : String(e));
    } finally {
      loading.current = false;
    }
  }, []);

  // Load what is on the phone first (BAS-1: the basket opens without network), then refresh.
  useEffect(() => {
    (async () => {
      void requestPersistence();
      const [b, s, idx] = await Promise.all([
        readJson<BasketItem[]>(kv, KEYS.basket, []),
        readJson<Settings>(kv, KEYS.settings, defaultSettings),
        readJson<FeedIndex | null>(kv, KEYS.feedIndex, null),
      ]);
      setBasket(b);
      setSettings({ ...defaultSettings, ...s, terms: { ...defaultSettings.terms, ...s.terms } });
      setFeedIndex(idx);
      const cached: StoreFeed[] = [];
      for (const st of idx?.stores ?? []) {
        const raw = await kv.get(KEYS.feed(st.chainId));
        if (raw) cached.push(parseStoreFeed(JSON.parse(raw)));
      }
      setFeeds(cached);
      setReady(true);
      const checkedAt = Number((await kv.get("feed.checkedAt")) ?? 0);
      if (!cached.length || Date.now() - checkedAt > REFRESH_AFTER_MS) void refreshFeeds();
    })();
  }, [refreshFeeds]);

  const saveBasket = useCallback((updater: (prev: BasketItem[]) => BasketItem[]) => {
    setBasket((prev) => {
      const next = updater(prev);
      void writeJson(kv, KEYS.basket, next);
      return next;
    });
  }, []);

  const addFromHit = useCallback(
    (hit: SearchHit) =>
      saveBasket((prev) => {
        const existing = prev.find((p) => p.code === hit.code && p.codeChain === hit.codeChain);
        if (existing) return prev.map((p) => (p === existing ? { ...p, qty: p.qty + 1 } : p));
        return [
          ...prev,
          { id: newId(), code: hit.code, codeChain: hit.codeChain, name: hit.name, maker: hit.maker || undefined, qty: 1, mode: "exact", addedAt: Date.now() },
        ];
      }),
    [saveBasket],
  );

  const setQty = useCallback(
    (id: string, qty: number) => saveBasket((prev) => prev.map((p) => (p.id === id ? { ...p, qty: Math.max(0, qty) } : p))),
    [saveBasket],
  );
  const removeItem = useCallback((id: string) => saveBasket((prev) => prev.filter((p) => p.id !== id)), [saveBasket]);

  const saveSettings = useCallback((updater: (prev: Settings) => Settings) => {
    setSettings((prev) => {
      const next = updater(prev);
      void writeJson(kv, KEYS.settings, next);
      return next;
    });
  }, []);
  const setTerms = useCallback(
    (chainId: string, terms: ChainTerms) => saveSettings((prev) => ({ ...prev, terms: { ...prev.terms, [chainId]: terms } })),
    [saveSettings],
  );
  const setClub = useCallback(
    (chainId: string, member: boolean) => saveSettings((prev) => ({ ...prev, clubs: { ...prev.clubs, [chainId]: member } })),
    [saveSettings],
  );
  const setDeliveryOffset = useCallback((days: number) => saveSettings((prev) => ({ ...prev, deliveryOffset: days })), [saveSettings]);
  const deliveryDay = israelDay(settings.deliveryOffset ?? 1);

  const searchIndex = useMemo(() => buildSearchIndex(feeds), [feeds]);

  const quote = useMemo(() => {
    if (!feeds.length || !basket.some((b) => b.qty > 0)) return null;
    const stores = feeds
      .filter((f) => settings.enabledChains.includes(f.chainId))
      .map((f) => ({
        chainId: f.chainId,
        name: chainNames[f.chainId] ?? f.chainId,
        feed: f,
        terms: settings.terms[f.chainId] ?? defaultChainTerms[f.chainId] ?? { deliveryFee: 0, minOrder: 0 },
        clubMember: !!settings.clubs?.[f.chainId],
      }));
    return quoteBasket(basket, stores, { day: deliveryDay });
  }, [basket, feeds, settings, deliveryDay]);

  const value: AppState = {
    ready, basket, settings, feeds, feedIndex, feedStatus, feedError, searchIndex, quote,
    addFromHit, setQty, removeItem, setTerms, setClub, setDeliveryOffset, deliveryDay, refreshFeeds,
  };
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useApp(): AppState {
  const v = useContext(Ctx);
  if (!v) throw new Error("useApp outside AppStateProvider");
  return v;
}
