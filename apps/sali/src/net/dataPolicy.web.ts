// iPhone web app: the browser decides; nothing large is downloaded automatically there.
export type CellularChoice = "ask" | "yes" | "no";
export type Connection = "wifi" | "cellular" | "none" | "unknown";
export const CELLULAR_KEY = "net.cellular";
export async function getCellularChoice(): Promise<CellularChoice> {
  return "ask";
}
export async function setCellularChoice(_: CellularChoice): Promise<void> {}
export async function connection(): Promise<Connection> {
  return typeof navigator !== "undefined" && navigator.onLine === false ? "none" : "unknown";
}
export async function mayDownloadNow(): Promise<boolean> {
  return (await connection()) !== "none";
}
