import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { AppState as RNAppState, Platform } from "react-native";
import {
  KEYS,
  FEED_BASE_URL,
  buildCatalogAsync,
  buildSearchIndex,
  buildSearchIndexAsync,
  chainNames,
  config,
  defaultChainTerms,
  israelDay,
  parseFeedText,
  quoteBasket,
  basketFromCart,
  readJson,
  writeJson,
  type BasketItem,
  type CartLine,
  type Catalog,
  type CatalogProduct,
  type CatalogType,
  type ChainTerms,
  type DeliveryAddress,
  type CoverageState,
  type CoverageStatus,
  type CoverageLevel,
  cityListSource,
  coverageFromCityList,
  coverageOf,
  setCoverage,
  quoteFreshSplit,
  type FreshSplit,
  type FeedIndex,
  type QuoteResult,
  type SearchHit,
  type Settings,
  type StoreFeed,
} from "@sali/core";
import { kv, requestPersistence } from "@/storage/kv";
import { COLLECT_CHAINS, PROXY_BASE, collectChain, collectorAvailable, resetStop, stopCollection, uploadFeed, type CollectResult } from "@/collector/collect";
import { connection, mayDownloadNow } from "@/net/dataPolicy";
import { backgroundUpdate } from "@/updates";
import { logProblem, setActivity } from "@/diag/errorLog";
import { MY_STORE_KEY, saveCollectedBranches, type MyStore } from "@/state/branches";
import { getConnectionCode, setConnectionCode } from "@/storage/secret";

type FeedStatus = "idle" | "loading" | "error";

interface AppState {
  ready: boolean;
  basket: BasketItem[];
  settings: Settings;
  feeds: StoreFeed[];
  feedIndex: FeedIndex | null;
  feedStatus: FeedStatus;
  feedError?: string;
  getSearchIndex: () => ReturnType<typeof buildSearchIndex>;
  quote: QuoteResult | null;
  addFromHit: (hit: SearchHit) => void;
  /** Product types for search and "no brand preference" (built after prices load). */
  catalog: Catalog | null;
  addProduct: (p: Pick<CatalogProduct, "code" | "codeChain" | "name" | "maker">, qty?: number) => string;
  addType: (t: CatalogType, qty?: number) => string;
  setItemQty: (id: string, qty: number) => void;
  /** Put back an item exactly as it was (undo). */
  restoreItem: (item: BasketItem) => void;
  /** Replace the whole basket (undo of a bigger change). */
  replaceBasket: (items: BasketItem[]) => void;
  /** The site's cart becomes the basket; returns the counts and the old basket for undo. */
  saveCartAsBasket: (lines: CartLine[]) => { updated: number; added: number; zeroed: number; previous: BasketItem[] };
  setQty: (id: string, qty: number) => void;
  removeItem: (id: string) => void;
  setTerms: (chainId: string, terms: ChainTerms) => void;
  setClub: (chainId: string, member: boolean) => void;
  setDeliveryOffset: (days: number) => void;
  deliveryDay: string;
  refreshFeeds: (force?: boolean) => Promise<void>;
  /** Android: collect Victory, Carrefour and Hazi Hinam on the phone (and upload with the code). */
  collectNow: (opts?: { auto?: boolean }) => Promise<void>;
  /** Stop a running collection at its next step. */
  stopCollect: () => void;
  collecting: boolean;
  /** The current collection was started by opening the app (shown as a quiet line). */
  collectingAuto: boolean;
  collectLog: string[];
  collectResults: CollectResult[];
  uploadCode: string;
  setUploadCode: (code: string) => void;
  /** The cart-fill screen is open: the automatic price collection waits. */
  setFillActive: (active: boolean) => void;
  /** Split basket: fresh items in person at the nearby supermarket, the rest by delivery. */
  freshSplit: FreshSplit | null;
  /** Per item: true = buy in person, false = delivery, undefined = the default for its type. */
  setInStore: (id: string, inStore: boolean | undefined) => void;
  myStore: MyStore | null;
  setMyStore: (s: MyStore | null) => void;
  /** Which chains deliver to the saved address (COV-3); "no" leaves the comparison. */
  coverage: CoverageState | null;
  setChainCoverage: (chainId: string, status: CoverageStatus, level?: CoverageLevel) => void;
  /** Delivery address, on this phone only (null = not set). */
  address: DeliveryAddress | null;
  setAddress: (a: DeliveryAddress | null) => void;
}

const Ctx = createContext<AppState | null>(null);

const defaultSettings: Settings = {
  terms: { ...defaultChainTerms },
  enabledChains: Object.keys(defaultChainTerms),
  clubs: {},
  deliveryOffset: 1,
};

const REFRESH_AFTER_MS = 60 * 60 * 1000;

/** Every download has a time limit that covers the whole body (Expo's fetch resolves at the
 * headers), so a stalled connection never leaves a screen waiting. */
async function fetchText(url: string, init: RequestInit = {}, ms = 60_000): Promise<{ ok: boolean; status: number; text: string }> {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), ms);
  try {
    const r = await fetch(url, { ...init, signal: ctl.signal });
    return { ok: r.ok, status: r.status, text: r.ok ? await r.text() : "" };
  } finally {
    clearTimeout(timer);
  }
}
const ADDRESS_KEY = "address.v1";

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
      const res = await fetchText(`${FEED_BASE_URL}/index.json`, { cache: "no-store" });
      if (!res.ok) throw new Error(`index ${res.status}`);
      const index = JSON.parse(res.text) as FeedIndex;
      const next: StoreFeed[] = [];
      for (const s of index.stores) {
        if (!s.updatedAt) continue;
        const cachedStore = cachedIndex?.stores.find((c) => c.chainId === s.chainId);
        const cachedRaw = force || cachedStore?.updatedAt !== s.updatedAt ? null : await kv.get(KEYS.feed(s.chainId));
        let feed = cachedRaw ? parseFeedText(cachedRaw) : null;
        if (!feed) {
          const r = await fetchText(`${FEED_BASE_URL}/${s.chainId}.json`);
          if (!r.ok) continue;
          const raw = r.text;
          // Saved only after it parses as a feed, so a bad download can never block the next start.
          feed = parseFeedText(raw);
          if (!feed) continue;
          await kv.set(KEYS.feed(s.chainId), raw);
        }
        next.push(feed);
      }
      // Chains collected by the Android phone in Israel, shared through the proxy.
      try {
        const pr = await fetchText(`${PROXY_BASE}/v1/feed/index.json`, { cache: "no-store" });
        if (pr.ok) {
          const pIndex = JSON.parse(pr.text) as FeedIndex;
          const local = await readJson<FeedIndex["stores"]>(kv, "feed.local.index", []);
          for (const s of pIndex.stores ?? []) {
            const mine = local.find((l) => l.chainId === s.chainId);
            const cachedStore = cachedIndex?.stores.find((c) => c.chainId === s.chainId);
            let raw: string | null = null;
            if (mine?.updatedAt && s.updatedAt && mine.updatedAt >= s.updatedAt) raw = await kv.get(KEYS.feed(s.chainId));
            else if (!force && cachedStore?.updatedAt === s.updatedAt) raw = await kv.get(KEYS.feed(s.chainId));
            let feed = raw ? parseFeedText(raw) : null;
            if (!feed) {
              const r = await fetchText(`${PROXY_BASE}/v1/feed/${s.chainId}.json`);
              if (!r.ok) continue;
              raw = r.text;
              feed = parseFeedText(raw);
              if (!feed || feed.chainId !== s.chainId) continue;
              await kv.set(KEYS.feed(s.chainId), raw);
            }
            next.push(feed);
            index.stores.push(mine && mine.updatedAt && s.updatedAt && mine.updatedAt > s.updatedAt ? mine : s);
          }
        }
      } catch {
        /* the shared chains are optional */
      }
      const localOnly = await readJson<FeedIndex["stores"]>(kv, "feed.local.index", []);
      for (const l of localOnly) {
        if (index.stores.some((s) => s.chainId === l.chainId)) continue;
        const raw = await kv.get(KEYS.feed(l.chainId));
        const feed = raw ? parseFeedText(raw) : null;
        if (feed) {
          next.push(feed);
          index.stores.push(l);
        }
      }
      await writeJson(kv, KEYS.feedIndex, index);
      await kv.set("feed.checkedAt", String(Date.now()));
      setFeedIndex(index);
      if (next.length) setFeeds(next);
      setFeedStatus("idle");
    } catch (e) {
      logProblem("רענון מחירים", e);
      setFeedStatus("error");
      setFeedError(e instanceof Error ? e.message : String(e));
    } finally {
      loading.current = false;
    }
  }, []);

  // Load what is on the phone first (BAS-1: the basket opens without network), then refresh.
  useEffect(() => {
    (async () => {
      try {
      void requestPersistence();
      const [b, s, idx, addr] = await Promise.all([
        readJson<BasketItem[]>(kv, KEYS.basket, []),
        readJson<Settings>(kv, KEYS.settings, defaultSettings),
        readJson<FeedIndex | null>(kv, KEYS.feedIndex, null),
        readJson<DeliveryAddress | null>(kv, ADDRESS_KEY, null),
      ]);
      setBasket(b);
      setAddressState(addr);
      setSettings({ ...defaultSettings, ...s, terms: { ...defaultSettings.terms, ...s.terms } });
      setFeedIndex(idx);
      const cached: StoreFeed[] = [];
      for (const st of idx?.stores ?? []) {
        // A saved feed that no longer parses is dropped (and downloaded again), never fatal.
        const raw = await kv.get(KEYS.feed(st.chainId)).catch(() => null);
        const feed = raw ? parseFeedText(raw) : null;
        if (feed) cached.push(feed);
        else if (raw) void kv.remove(KEYS.feed(st.chainId));
      }
      setFeeds(cached);
      setReady(true);
      const checkedAt = Number((await kv.get("feed.checkedAt")) ?? 0);
      if (!cached.length || Date.now() - checkedAt > REFRESH_AFTER_MS) void refreshFeeds();
      } finally {
        // The basket always opens, even if something stored on the phone could not be read (BAS-1).
        setReady(true);
      }
    })();
  }, [refreshFeeds]);

  // The basket is computed here, not inside a state updater: React may run an updater later,
  // and addType/addProduct must return the new item's id at once (several adds in a row, the
  // assistant's add_item, paste's undo).
  const basketRef = useRef<BasketItem[]>([]);
  basketRef.current = basket;
  const saveBasket = useCallback((updater: (prev: BasketItem[]) => BasketItem[]) => {
    const next = updater(basketRef.current);
    basketRef.current = next;
    setBasket(next);
    void writeJson(kv, KEYS.basket, next);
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
  const restoreItem = useCallback(
    (item: BasketItem) => saveBasket((prev) => (prev.some((p) => p.id === item.id) ? prev.map((p) => (p.id === item.id ? item : p)) : [...prev, item])),
    [saveBasket],
  );

  const replaceBasket = useCallback((items: BasketItem[]) => saveBasket(() => items), [saveBasket]);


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

  const [address, setAddressState] = useState<DeliveryAddress | null>(null);
  const [coverage, setCoverageState] = useState<CoverageState | null>(null);
  const [coverageLoaded, setCoverageLoaded] = useState(false);
  const [myStore, setMyStoreState] = useState<MyStore | null>(null);
  useEffect(() => {
    void readJson<MyStore | null>(kv, MY_STORE_KEY, null).then(setMyStoreState, () => {});
  }, []);
  const setMyStore = useCallback((st: MyStore | null) => {
    setMyStoreState(st);
    if (st) void writeJson(kv, MY_STORE_KEY, st);
    else void kv.remove(MY_STORE_KEY);
  }, []);
  useEffect(() => {
    void readJson<CoverageState | null>(kv, "coverage.v1", null).then(
      (v) => {
        setCoverageState(v);
        setCoverageLoaded(true);
      },
      () => setCoverageLoaded(true),
    );
  }, []);
  const addressRef = useRef<DeliveryAddress | null>(null);
  addressRef.current = address;
  const setChainCoverage = useCallback((chainId: string, status: CoverageStatus, level: CoverageLevel = "user") => {
    const a = addressRef.current;
    if (!a) return;
    setCoverageState((prev) => {
      const next = setCoverage(prev, a, chainId, status, level);
      void writeJson(kv, "coverage.v1", next);
      return next;
    });
  }, []);
  // Chains that publish their delivery settlements: the list comes to the phone and the city is
  // compared here (nothing about the user is sent). Once per address and chain, until the answer
  // expires; a failed download simply leaves "not checked".
  useEffect(() => {
    if (!address?.city || !coverageLoaded) return;
    for (const [chainId, url] of Object.entries(cityListSource)) {
      if (coverageOf(coverage, chainId, address).status !== "unknown") continue;
      const ctl = new AbortController();
      const timer = setTimeout(() => ctl.abort(), 15_000);
      void fetch(url, { signal: ctl.signal, headers: { accept: "application/json" }, credentials: "omit" })
        .then((r) => (r.ok ? r.json() : null))
        .then((j: any) => {
          const cities: string[] = (j?.Results?.Cities ?? []).map((x: any) => String(x?.Name ?? "")).filter(Boolean);
          const st = coverageFromCityList(address.city, cities);
          if (st !== "unknown") setChainCoverage(chainId, st, "city");
        })
        .catch(() => {})
        .finally(() => clearTimeout(timer));
    }
    // Only when the address changes or the saved answers are first read.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [address, coverageLoaded]);
  const setAddress = useCallback((a: DeliveryAddress | null) => {
    setAddressState(a);
    if (a) void writeJson(kv, ADDRESS_KEY, a);
    else {
      // Deleting the address also deletes what was learned about it.
      void kv.remove(ADDRESS_KEY);
      void kv.remove("coverage.v1");
      setCoverageState(null);
    }
  }, []);

  const [collecting, setCollecting] = useState(false);
  const [collectingAuto, setCollectingAuto] = useState(false);
  const collectingRef = useRef(false);
  const [collectLog, setCollectLog] = useState<string[]>([]);
  const [collectResults, setCollectResults] = useState<CollectResult[]>([]);
  const [uploadCode, setUploadCodeState] = useState("");
  useEffect(() => {
    void getConnectionCode().then(setUploadCodeState, () => setUploadCodeState(""));
  }, []);
  const setUploadCode = useCallback((code: string) => {
    setUploadCodeState(code.trim());
    void setConnectionCode(code);
  }, []);

  const fillActive = useRef(false);
  const setFillActive = useCallback((active: boolean) => {
    fillActive.current = active;
  }, []);

  const collectNow = useCallback(async (opts?: { auto?: boolean }) => {
    if (collectingRef.current) return;
    collectingRef.current = true;
    resetStop();
    // Written before starting: a run that is killed or fails is not retried on every opening.
    await kv.set("collect.attemptAt", String(Date.now()));
    setCollecting(true);
    setCollectingAuto(!!opts?.auto);
    setCollectLog([]);
    const results: CollectResult[] = [];
    const log = (line: string) => setCollectLog((l) => [...l, line]);
    const code = await getConnectionCode().catch(() => "");
    try {
      for (const chainId of Object.keys(COLLECT_CHAINS)) {
        setActivity(`איסוף ${COLLECT_CHAINS[chainId].name}`);
        const { result, feedJson, branches } = await collectChain(chainId, log);
        if (branches) await saveCollectedBranches(chainId, branches).catch(() => {});
        if (result.error && result.error !== "נעצר") logProblem(`איסוף ${result.chain}`, result.error);
        if (result.error === "נעצר") {
          log("האיסוף נעצר");
          break;
        }
        if (feedJson) {
          await kv.set(KEYS.feed(chainId), feedJson);
          const local = (await readJson<FeedIndex["stores"]>(kv, "feed.local.index", [])).filter((x) => x.chainId !== chainId);
          local.push({ chainId, chain: result.chain, storeId: result.storeId, storeName: result.storeName, ok: true, items: result.items, updatedAt: result.updatedAt });
          await writeJson(kv, "feed.local.index", local);
          if (code) {
            try {
              result.uploaded = await uploadFeed(chainId, feedJson, result, code);
              log(`${result.chain}: ${result.uploaded === true ? "שותף לאייפון" : `לא שותף: ${result.uploaded}`}`);
            } catch (e) {
              result.uploaded = e instanceof Error ? e.message : String(e);
            }
          }
        }
        results.push(result);
        setCollectResults([...results]);
      }
      // A run where every chain failed (no network) is tried again on the next opening.
      if (results.some((r) => r.ok)) await kv.set("collect.lastAt", String(Date.now()));
      // Wait for a feed refresh that is already running (at most a minute), then refresh.
      for (let i = 0; loading.current && i < 120; i++) await new Promise((r) => setTimeout(r, 500));
      await refreshFeeds(false);
    } catch (e) {
      logProblem("איסוף מחירים", e);
    } finally {
      setActivity("");
      collectingRef.current = false;
      setCollecting(false);
      setCollectingAuto(false);
    }
  }, [refreshFeeds]);

  // Opening the app (or coming back to it) collects Victory, Carrefour and Hazi Hinam again
  // when their prices are older than config.autoCollectHours. Android only, in the background.
  // App updates: on Wi‑Fi the system downloads them by itself (updates.checkAutomatically
  // WIFI_ONLY); on mobile data only if the user allowed it. Applied the next time the app opens.
  useEffect(() => {
    if (!ready || Platform.OS !== "android") return;
    void connection().then((c) => {
      if (c === "cellular") void backgroundUpdate(mayDownloadNow);
    });
  }, [ready]);

  useEffect(() => {
    if (!ready || !collectorAvailable || Platform.OS !== "android") return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const check = async () => {
      if (fillActive.current || collectingRef.current) return;
      const last = Number((await kv.get("collect.lastAt")) ?? 0);
      if (Date.now() - last < config.autoCollectHours * 3600_000) return;
      // After an attempt that did not finish well, wait an hour before the next automatic one.
      const attempt = Number((await kv.get("collect.attemptAt")) ?? 0);
      if (attempt > last && Date.now() - attempt < 3600_000) return;
      // Wi‑Fi, or mobile data if the user allowed it (asked once).
      if (!(await mayDownloadNow())) return;
      clearTimeout(timer);
      // A short wait lets the basket screen draw first.
      timer = setTimeout(() => {
        if (!fillActive.current) void collectNow({ auto: true });
      }, 2500);
    };
    void check();
    const sub = RNAppState.addEventListener("change", (st) => {
      if (st === "active") void check();
    });
    return () => {
      clearTimeout(timer);
      sub.remove();
    };
  }, [ready, collectNow]);

  // Barcode search index: built on first use only, not at startup.
  const searchCache = useRef<{ feeds: StoreFeed[]; index: ReturnType<typeof buildSearchIndex> } | null>(null);
  const getSearchIndex = useCallback(() => {
    if (searchCache.current?.feeds !== feeds) searchCache.current = { feeds, index: buildSearchIndex(feeds) };
    return searchCache.current.index;
  }, [feeds]);
  // Built in steps soon after the prices load, so the first search does not freeze the screen.
  useEffect(() => {
    if (!feeds.length) return;
    let cancelled = false;
    const t = setTimeout(() => {
      void buildSearchIndexAsync(feeds, () => new Promise((r) => setTimeout(r, 0))).then((index) => {
        if (!cancelled && searchCache.current?.feeds !== feeds) searchCache.current = { feeds, index };
      });
    }, 4000);
    return () => {
      cancelled = true;
      clearTimeout(t);
    };
  }, [feeds]);

  // Product types: built in small steps so the screen never freezes, and only when the
  // feeds really changed (same chains and update times = same catalog).
  const [catalog, setCatalog] = useState<Catalog | null>(null);
  const feedKey = feeds.map((f) => `${f.chainId}@${f.updatedAt}`).sort().join("|");
  const builtKey = useRef("");
  useEffect(() => {
    if (!feeds.length || builtKey.current === feedKey) return;
    let cancelled = false;
    const pause = () => new Promise<void>((r) => setTimeout(r, 4));
    void buildCatalogAsync(feeds, async () => {
      if (cancelled) throw new Error("cancelled");
      await pause();
    })
      .then((cat) => {
        if (cancelled) return;
        builtKey.current = feedKey;
        setCatalog(cat);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [feedKey]);

  const addProduct = useCallback(
    (p: Pick<CatalogProduct, "code" | "codeChain" | "name" | "maker">, qty = 1) => {
      let id = "";
      saveBasket((prev) => {
        const existing = prev.find((b) => b.mode === "exact" && b.code === p.code && b.codeChain === p.codeChain);
        if (existing) {
          id = existing.id;
          return prev.map((b) => (b === existing ? { ...b, qty: b.qty + qty } : b));
        }
        id = newId();
        return [...prev, { id, code: p.code, codeChain: p.codeChain, name: p.name, maker: p.maker || undefined, qty, mode: "exact", addedAt: Date.now() }];
      });
      return id;
    },
    [saveBasket],
  );

  const saveCartAsBasket = useCallback(
    (lines: CartLine[]) => {
      const previous = basketRef.current;
      const sigOf = (code: string) => {
        if (!catalog) return undefined;
        for (const t of catalog.types.values()) if (t.products.some((p) => p.code === code)) return t.sig;
        return undefined;
      };
      const r = basketFromCart(previous, lines, newId, sigOf);
      saveBasket(() => r.next);
      return { updated: r.updated, added: r.added, zeroed: r.zeroed, previous };
    },
    [catalog, saveBasket],
  );

  const addType = useCallback(
    (t: CatalogType, qty = 1) => {
      let id = "";
      saveBasket((prev) => {
        const existing = prev.find((b) => b.mode === "any" && b.sig === t.sig);
        if (existing) {
          id = existing.id;
          return prev.map((b) => (b === existing ? { ...b, qty: b.qty + qty } : b));
        }
        id = newId();
        const sample = t.products[0];
        return [...prev, { id, code: sample?.code ?? "", codeChain: sample?.codeChain, name: t.label, qty, mode: "any", sig: t.sig, addedAt: Date.now() }];
      });
      return id;
    },
    [saveBasket],
  );

  const quoteStores = useMemo(() => {
    return feeds
      .filter((f) => settings.enabledChains.includes(f.chainId))
      // COV-3: a chain the user marked as not delivering to his address is left out.
      .filter((f) => coverageOf(coverage, f.chainId, address).status !== "no")
      .map((f) => ({
        chainId: f.chainId,
        name: chainNames[f.chainId] ?? f.chainId,
        feed: f,
        terms: settings.terms[f.chainId] ?? defaultChainTerms[f.chainId] ?? { deliveryFee: 0, minOrder: 0 },
        clubMember: !!settings.clubs?.[f.chainId],
        typeItems: catalog?.byStore.get(f.chainId),
      }));
  }, [feeds, settings, catalog, coverage, address]);

  const quote = useMemo(() => {
    if (!feeds.length || !basket.some((b) => b.qty > 0)) return null;
    return quoteBasket(basket, quoteStores, { day: deliveryDay });
  }, [basket, feeds.length, quoteStores, deliveryDay]);

  // Sold by weight in any feed = fresh by default (produce, meat, fish).
  const weightedOf = useCallback(
    (b: BasketItem) => feeds.some((f) => f.items.get(b.code)?.weighted),
    [feeds],
  );
  const freshSplit = useMemo(() => {
    if (!feeds.length || !basket.some((b) => b.qty > 0)) return null;
    return quoteFreshSplit(basket, quoteStores, { day: deliveryDay }, weightedOf);
  }, [basket, feeds.length, quoteStores, deliveryDay, weightedOf]);

  const setInStore = useCallback(
    (id: string, inStore: boolean | undefined) => saveBasket((prev) => prev.map((p) => (p.id === id ? { ...p, inStore } : p))),
    [saveBasket],
  );

  const value: AppState = {
    ready, basket, settings, feeds, feedIndex, feedStatus, feedError, getSearchIndex, quote,
    addFromHit, catalog, addProduct, addType, setItemQty: setQty, setQty, removeItem, restoreItem, replaceBasket, saveCartAsBasket, setTerms, setClub, setDeliveryOffset, deliveryDay, refreshFeeds,
    collectNow, stopCollect: stopCollection, collecting, collectingAuto, collectLog, collectResults, uploadCode, setUploadCode, address, setAddress, setFillActive, coverage, setChainCoverage, freshSplit, setInStore, myStore, setMyStore,
  };
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useApp(): AppState {
  const v = useContext(Ctx);
  if (!v) throw new Error("useApp outside AppStateProvider");
  return v;
}
