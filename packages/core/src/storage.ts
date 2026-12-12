// One repository interface; Android uses SQLite, the iPhone web app IndexedDB (docs/05).
// v0.1 stores documents by key; tables per entity come with M1.

export interface KeyValueStore {
  get(key: string): Promise<string | null>;
  set(key: string, value: string): Promise<void>;
  remove(key: string): Promise<void>;
}

export const KEYS = {
  basket: "basket.v1",
  settings: "settings.v1",
  feedIndex: "feed.index.v1",
  feed: (chainId: string) => `feed.${chainId}.v1`,
  agentLog: "agent.log.v1",
} as const;

export async function readJson<T>(store: KeyValueStore, key: string, fallback: T): Promise<T> {
  try {
    const raw = await store.get(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

export async function writeJson(store: KeyValueStore, key: string, value: unknown): Promise<void> {
  await store.set(key, JSON.stringify(value));
}
