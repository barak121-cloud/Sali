// iPhone web app: no Keystore in the browser; the code stays in this site's IndexedDB.
import { kv } from "./kv";

export async function getConnectionCode(): Promise<string> {
  return ((await kv.get("upload.code")) ?? "").trim();
}

export async function setConnectionCode(code: string): Promise<void> {
  await kv.set("upload.code", code.trim());
}
