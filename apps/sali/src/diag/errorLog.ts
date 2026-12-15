// A local log of problems, kept only on this phone (rule 2: no crash reporter that sends data).
// The user can copy it from Settings and send it to whoever helps him.
import { scrubMessage } from "@sali/core";
import { AppState as RNAppState } from "react-native";
import { getSync, kv, setSync } from "@/storage/kv";

const KEY = "diag.log.v1";
const MAX = 120;
const KEEP_MS = 14 * 24 * 3600_000;

export interface DiagEntry {
  at: number;
  where: string;
  msg: string;
}

let queue: Promise<void> = Promise.resolve();
const listeners = new Set<() => void>();

/** Short, without personal details (emails, phone numbers, long numbers, street words are cut). */
const clean = (s: string) => scrubMessage(s.replace(/\s+/g, " ")).slice(0, 300);

/** A crash ends the process right after the handler: write it synchronously, now. */
function logFatalSync(where: string, e: unknown): void {
  try {
    const list: DiagEntry[] = JSON.parse(getSync(KEY) ?? "[]");
    list.push({ at: Date.now(), where, msg: clean(e instanceof Error ? `${e.name}: ${e.message}` : String(e)) });
    setSync(KEY, JSON.stringify(list.slice(-MAX)));
  } catch {
    /* nothing more can be done */
  }
}

export function logProblem(where: string, e: unknown): void {
  const msg = clean(e instanceof Error ? `${e.name}: ${e.message}` : String(e));
  queue = queue
    .then(async () => {
      const list = await readLog();
      const now = Date.now();
      list.push({ at: now, where: clean(where).slice(0, 60), msg });
      const kept = list.filter((x) => now - x.at < KEEP_MS).slice(-MAX);
      await kv.set(KEY, JSON.stringify(kept));
      listeners.forEach((l) => l());
    })
    .catch(() => {});
}

export async function readLog(): Promise<DiagEntry[]> {
  try {
    const v = JSON.parse((await kv.get(KEY)) ?? "[]");
    return Array.isArray(v) ? v : [];
  } catch {
    return [];
  }
}

export async function clearLog(): Promise<void> {
  await kv.remove(KEY);
  listeners.forEach((l) => l());
}

export function onLogChange(l: () => void): () => void {
  listeners.add(l);
  return () => listeners.delete(l);
}

export function formatLog(list: DiagEntry[]): string {
  return list
    .map((x) => `${new Date(x.at).toISOString().slice(0, 19).replace("T", " ")} · ${x.where} · ${x.msg}`)
    .join("\n");
}

let installed = false;

/** Catches errors nobody handled, and notes when the screen was stuck for more than 3 seconds. */
export function installDiagnostics(): void {
  if (installed) return;
  installed = true;
  const g = globalThis as unknown as {
    ErrorUtils?: { getGlobalHandler(): (e: unknown, fatal?: boolean) => void; setGlobalHandler(h: (e: unknown, fatal?: boolean) => void): void };
    HermesInternal?: { enablePromiseRejectionTracker?: (o: { allRejections: boolean; onUnhandled: (id: number, e: unknown) => void }) => void };
  };
  const prev = g.ErrorUtils?.getGlobalHandler();
  g.ErrorUtils?.setGlobalHandler((e, fatal) => {
    if (fatal) logFatalSync("קריסה", e);
    else logProblem("שגיאה", e);
    prev?.(e, fatal);
  });
  try {
    g.HermesInternal?.enablePromiseRejectionTracker?.({
      allRejections: true,
      onUnhandled: (_id, e) => logProblem("הבטחה שלא טופלה", e),
    });
  } catch {
    /* not available on this engine */
  }
  // Stall watchdog: a 1-second timer that fired much later means the screen did not respond.
  // Timers stop while the app is in the background, so that time is never counted.
  let last = Date.now();
  let active = RNAppState.currentState === "active";
  RNAppState.addEventListener("change", (st) => {
    active = st === "active";
    last = Date.now();
  });
  setInterval(() => {
    const now = Date.now();
    const late = now - last - 1000;
    if (active && late > 3000) logProblem("מסך תקוע", `${Math.round(late / 1000)} שניות${activity ? ` (${activity})` : ""}`);
    last = now;
  }, 1000);
}

let activity = "";
/** What the app is busy with, for the stall note ("איסוף קרפור"…). Empty when idle. */
export function setActivity(a: string): void {
  activity = a;
}
