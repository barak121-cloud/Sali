// iPhone web app: personal data in IndexedDB in Safari, on the phone only (docs/05).
import Dexie, { type Table } from "dexie";
import type { KeyValueStore } from "@sali/core";

class SaliDb extends Dexie {
  kv!: Table<{ key: string; value: string }, string>;
  constructor() {
    super("sali");
    this.version(1).stores({ kv: "key" });
  }
}

const db = new SaliDb();

export const kv: KeyValueStore = {
  get: async (key) => (await db.kv.get(key))?.value ?? null,
  set: async (key, value) => {
    await db.kv.put({ key, value });
  },
  remove: async (key) => {
    await db.kv.delete(key);
  },
};

/** Ask Safari not to evict the data (home-screen web apps). */
export async function requestPersistence(): Promise<boolean> {
  try {
    return (await navigator.storage?.persist?.()) ?? false;
  } catch {
    return false;
  }
}

/** The web app has no synchronous store; crash notes are kept in memory only there. */
export function setSync(_key: string, _value: string): void {}
export function getSync(_key: string): string | null {
  return null;
}
