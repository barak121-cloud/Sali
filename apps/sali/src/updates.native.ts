import * as Updates from "expo-updates";

export const updatesInfo = (): string =>
  Updates.isEnabled ? `${Updates.updateId ? Updates.updateId.slice(0, 8) : "מובנית"} · ${Updates.channel ?? ""}` : "פיתוח";

/** Returns a short status line; reloads the app when an update was downloaded. */
export async function checkAndApplyUpdate(): Promise<string> {
  if (!Updates.isEnabled) return "עדכונים לא פעילים בגרסת פיתוח";
  const r = await Updates.checkForUpdateAsync();
  if (!r.isAvailable) return "יש לך את הגרסה האחרונה";
  await Updates.fetchUpdateAsync();
  await Updates.reloadAsync();
  return "מעדכן…";
}
