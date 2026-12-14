// The connection code (it is also the device token for the bot) is kept by expo-secure-store,
// encrypted with a key in the Android Keystore, not in the app's SQLite file (CLAUDE.md rule 3).
// keychainAccessible applies on iOS only; Android needs no option for this.
import * as SecureStore from "expo-secure-store";
import { kv } from "./kv";

const KEY = "sali.connection.code";
const OPTS = { keychainAccessible: SecureStore.WHEN_UNLOCKED_THIS_DEVICE_ONLY };
let cache: string | null = null;

export async function getConnectionCode(): Promise<string> {
  if (cache !== null) return cache;
  let code = (await SecureStore.getItemAsync(KEY, OPTS)) ?? "";
  // One-time move from the older place (SQLite) to the Keystore.
  const old = await kv.get("upload.code");
  if (old !== null) {
    if (!code && old.trim()) {
      code = old.trim();
      await SecureStore.setItemAsync(KEY, code, OPTS);
    }
    await kv.remove("upload.code");
  }
  cache = code;
  return code;
}

export async function setConnectionCode(code: string): Promise<void> {
  const v = code.trim();
  cache = v;
  if (v) await SecureStore.setItemAsync(KEY, v, OPTS);
  else await SecureStore.deleteItemAsync(KEY, OPTS);
}
