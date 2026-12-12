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
