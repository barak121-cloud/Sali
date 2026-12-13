// Web: the iPhone web app always loads the latest version from the server.
export const updatesInfo = (): string => "רשת";
export async function checkAndApplyUpdate(): Promise<string> {
  if (typeof location !== "undefined") location.reload();
  return "מרענן…";
}
