// Android: personal data in SQLite on the phone (docs/05).
import Storage from "expo-sqlite/kv-store";
import type { KeyValueStore } from "@sali/core";

export const kv: KeyValueStore = {
  get: (key) => Storage.getItem(key),
  set: (key, value) => Storage.setItem(key, value),
  remove: (key) => Storage.removeItem(key),
};

export async function requestPersistence(): Promise<boolean> {
  return true; // app storage on Android is not evicted
}

/** Synchronous write, for the last moment before a crash ends the process. */
export function setSync(key: string, value: string): void {
  try {
    Storage.setItemSync(key, value);
  } catch {
    /* nothing more can be done */
  }
}
export function getSync(key: string): string | null {
  try {
    return Storage.getItemSync(key);
  } catch {
    return null;
  }
}
