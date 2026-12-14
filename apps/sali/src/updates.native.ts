import * as Updates from "expo-updates";

export const updatesInfo = (): string =>
  Updates.isEnabled ? `${Updates.updateId ? Updates.updateId.slice(0, 8) : "מובנית"} · ${Updates.channel ?? ""}` : "פיתוח";

/** Plain-language reason for an update failure (the raw message is kept short at the end). */
export function updateErrorText(e: unknown): string {
  const raw = e instanceof Error ? e.message : String(e);
  if (/resolve host|EAI_|UnknownHost|ENOTFOUND|Network|network|timeout|timed out|failed to connect|SocketTimeout/i.test(raw)) {
    return "הטלפון לא מצליח להגיע לשרת העדכונים (u.expo.dev). בדקו שיש אינטרנט ונסו רשת אחרת (Wi‑Fi או סלולר). אם מופעלים DNS פרטי, VPN, חוסם פרסומות או סינון תוכן, כבו אותם לרגע או אשרו את expo.dev, ונסו שוב.";
  }
  return `שגיאה בעדכון: ${raw.slice(0, 120)}`;
}

/** Returns a short status line; reloads the app when an update was downloaded. */
export async function checkAndApplyUpdate(): Promise<string> {
  if (!Updates.isEnabled) return "עדכונים לא פעילים בגרסת פיתוח";
  try {
    const r = await Updates.checkForUpdateAsync();
    if (!r.isAvailable) return "יש לך את הגרסה האחרונה";
    await Updates.fetchUpdateAsync();
  } catch (e) {
    return updateErrorText(e);
  }
  await Updates.reloadAsync();
  return "מעדכן…";
}

/** On opening: download a waiting update in the background (applied the next time the app
 * opens), only when the data policy allows. Never reloads the app while it is in use. */
export async function backgroundUpdate(allowed: () => Promise<boolean>): Promise<"none" | "downloaded" | "skipped" | "error"> {
  if (!Updates.isEnabled) return "none";
  try {
    if (!(await allowed())) return "skipped";
    const r = await Updates.checkForUpdateAsync();
    if (!r.isAvailable) return "none";
    await Updates.fetchUpdateAsync();
    return "downloaded";
  } catch {
    return "error";
  }
}
