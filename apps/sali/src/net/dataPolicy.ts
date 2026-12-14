// When may Sali download big files (price files, app updates) on mobile data?
// Asked once, remembered on the phone, changeable in Settings (decision 2026-12-14).
import { Alert } from "react-native";
import * as Network from "expo-network";
import { kv } from "@/storage/kv";

export type CellularChoice = "ask" | "yes" | "no";
export const CELLULAR_KEY = "net.cellular";

export async function getCellularChoice(): Promise<CellularChoice> {
  const v = await kv.get(CELLULAR_KEY).catch(() => null);
  return v === "yes" || v === "no" ? v : "ask";
}

export async function setCellularChoice(v: CellularChoice): Promise<void> {
  if (v === "ask") await kv.remove(CELLULAR_KEY);
  else await kv.set(CELLULAR_KEY, v);
}

export type Connection = "wifi" | "cellular" | "none" | "unknown";

export async function connection(): Promise<Connection> {
  try {
    const s = await Network.getNetworkStateAsync();
    if (s.isConnected === false || s.type === Network.NetworkStateType.NONE) return "none";
    if (s.type === Network.NetworkStateType.WIFI || s.type === Network.NetworkStateType.ETHERNET) return "wifi";
    if (s.type === Network.NetworkStateType.CELLULAR) return "cellular";
    return "unknown";
  } catch {
    return "unknown";
  }
}

let asking: Promise<boolean> | null = null;

/** The one-time question. Concurrent callers share one dialog. */
function ask(): Promise<boolean> {
  if (asking) return asking;
  asking = new Promise<boolean>((resolve) => {
    const done = (yes: boolean) => {
      void setCellularChoice(yes ? "yes" : "no");
      asking = null;
      resolve(yes);
    };
    Alert.alert(
      "עדכון בגלישה סלולרית?",
      "אין כרגע Wi‑Fi. עדכון מחירים ומבצעים מוריד כמה עשרות מגה, ועדכון לאפליקציה כמה מגה. לעדכן גם בגלישה סלולרית? אפשר לשנות את זה בכל רגע בהגדרות.",
      [
        { text: "רק ב‑Wi‑Fi", style: "cancel", onPress: () => done(false) },
        { text: "גם בסלולר", onPress: () => done(true) },
      ],
      { cancelable: false },
    );
  });
  return asking;
}

/** True when an automatic download may run now. A download the user starts by hand does not ask. */
export async function mayDownloadNow(): Promise<boolean> {
  const c = await connection();
  if (c === "none") return false;
  if (c !== "cellular") return true; // Wi‑Fi, Ethernet, or a type the phone did not report
  const choice = await getCellularChoice();
  if (choice === "yes") return true;
  if (choice === "no") return false;
  return ask();
}
