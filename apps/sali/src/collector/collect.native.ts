// Android only: downloads the transparency files of chains that block requests from outside
// Israel, builds the compact feed on the phone, and (with the connection code) uploads it
// so the iPhone gets the same prices. Public price data only; nothing personal is sent.
import { Gunzip, Gzip, strToU8 } from "fflate";
import {
  BlockScanner,
  ItemsCollector,
  PAYMENT_HOSTS,
  PromosCollector,
  TextFeeder,
  chainHosts,
  israelDay,
  leafFields,
  onlineStores,
  physicalBranches,
  type Branch,
  parseFileName,
  scanBlocks,
  stampToIso,
  type FeedIndexStore,
  type RawPromo,
} from "@sali/core";

export const PROXY_BASE = "https://sali.barak121.workers.dev";

interface Listed {
  name: string;
  url: string;
}

export interface CollectResult extends FeedIndexStore {
  promos?: number;
  sourceAt?: string;
  uploaded?: boolean | string;
  candidates?: string[];
}

/** Lets taps and scrolling through between chunks of a large file. */
const yieldToUi = () => new Promise<void>((r) => setTimeout(r, 0));

/** Hands control back when the current piece of work has run for more than ~12 ms. */
function pacer() {
  let last = Date.now();
  return async () => {
    if (Date.now() - last < 12) return;
    await yieldToUi();
    last = Date.now();
  };
}

// "עצירה" in Settings: the running collection stops at the next piece, and a download in
// progress is cut off at once.
let stopRequested = false;
let current: AbortController | null = null;
export function stopCollection(): void {
  stopRequested = true;
  current?.abort();
}
export function resetStop(): void {
  stopRequested = false;
}
function checkStop(): void {
  if (stopRequested) throw new Error("נעצר");
}

const UA = { "User-Agent": "Mozilla/5.0 (Linux; Android 14) Sali/0.1", Accept: "*/*" };

/** Download with a time limit that covers the whole body, not only the headers (the fetch in
 * Expo resolves at the headers and streams the body afterwards). */
async function download<T>(url: string, ms: number, read: (r: Response) => Promise<T>): Promise<T> {
  checkStop();
  const ctl = new AbortController();
  current = ctl;
  const timer = setTimeout(() => ctl.abort(), ms);
  try {
    const r = await fetch(url, { headers: UA, signal: ctl.signal });
    if (!r.ok) throw new Error(`${new URL(url).hostname} ${r.status}`);
    if (Number(r.headers.get("content-length") || 0) > MAX_DOWNLOAD) throw new Error("file too large");
    return await read(r);
  } catch (e) {
    if (stopRequested) throw new Error("נעצר");
    throw new Error(ctl.signal.aborted ? `${new URL(url).hostname}: לא ענה בזמן` : e instanceof Error ? e.message : String(e));
  } finally {
    clearTimeout(timer);
    if (current === ctl) current = null;
  }
}

const text = (url: string) => download(url, 45_000, (r) => r.text());

/** The portals that publish the files (never cart-fill sites, even if a chain gets both). */
const PORTAL_HOSTS = ["laibcatalog.co.il", "prices.carrefour.co.il", "shop.hazi-hinam.co.il"];

/** File links come from the portals' own pages. Only https, and never a shopping or payment
 * site: the phone's network stack shares cookies with the cart-fill browser, so a link to a
 * store site would carry the user's login. */
export function safeFileUrl(url: string): boolean {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return false;
  }
  if (u.protocol !== "https:" || u.username || u.password) return false;
  const host = u.hostname.toLowerCase();
  if (/^[\d.]+$/.test(host) || host === "localhost" || host.includes(":")) return false;
  if (PAYMENT_HOSTS.test(host)) return false;
  if (PORTAL_HOSTS.includes(host)) return true;
  return !Object.values(chainHosts).some((hosts) => hosts.some((h) => host === h || host.endsWith(`.${h}`)));
}

const MAX_DOWNLOAD = 60_000_000;
const MAX_UNPACKED = 200_000_000;

const safeName = (n: string) => /^[\w.\-]{3,120}$/.test(n);

/** Download one file and stream it: unzip → text → `sink`, a piece at a time. The file is never
 * held as one big string (Carrefour's promotion file unpacks to tens of MB). */
async function streamFile(url: string, sink: { pushText(t: string): void }): Promise<void> {
  if (!safeFileUrl(url)) throw new Error(`blocked link ${url.slice(0, 40)}`);
  const u8 = await download(url, 180_000, async (r) => new Uint8Array(await r.arrayBuffer()));
  if (u8.length > MAX_DOWNLOAD) throw new Error("file too large");
  const feeder = new TextFeeder(sink);
  const pace = pacer();
  // Unpacked bytes wait in a queue and go to the parser in small slices with a pause between
  // them: 16 KB of gzip can unpack to more than half a megabyte of text.
  const queue: Uint8Array[] = [];
  const SLICE = 32768;
  const drain = async () => {
    while (queue.length) {
      const c = queue.shift()!;
      for (let i = 0; i < c.length; i += SLICE) {
        checkStop();
        feeder.push(c.subarray(i, i + SLICE));
        await pace();
      }
    }
  };
  if (u8[0] === 0x1f && u8[1] === 0x8b) {
    let total = 0;
    const g = new Gunzip((chunk) => {
      total += chunk.length;
      if (total > MAX_UNPACKED) throw new Error("file too large unpacked");
      queue.push(chunk);
    });
    const STEP = 16384;
    for (let i = 0; i < u8.length; i += STEP) {
      checkStop();
      g.push(u8.subarray(i, i + STEP), i + STEP >= u8.length);
      await drain();
    }
  } else {
    queue.push(u8);
    await drain();
  }
}

async function readStores(url: string): Promise<Record<string, string>[]> {
  const stores: Record<string, string>[] = [];
  const scanner = new BlockScanner("Store", (b) => {
    const f = leafFields(b);
    if (f.storeid) stores.push(f);
  });
  await streamFile(url, { pushText: (t) => scanner.push(t) });
  return stores;
}

// --- portals (endpoints as in il-supermarket-scraper) ---------------------------------------

const VICTORY_EDI = ["7290696200003", "7290058103393"];

async function listVictory(): Promise<Listed[]> {
  const out: Listed[] = [];
  for (const edi of VICTORY_EDI) {
    try {
      const j = JSON.parse(await text(`https://laibcatalog.co.il/webapi/api/getfiles?edi=${edi}`));
      for (const e of Array.isArray(j) ? j : []) {
        const name = String(e.fileName ?? e.filename ?? e.name ?? "");
        if (safeName(name)) out.push({ name, url: `https://laibcatalog.co.il/webapi/${edi}/${encodeURIComponent(name)}` });
      }
    } catch {
      if (stopRequested) throw new Error("נעצר");
      /* try the next sub-chain */
    }
  }
  return out;
}

/** The text between `start` and the next `end` after the first `marker` (indexOf only). */
function after(html: string, marker: string, start: string, end: string): string | null {
  const m = html.indexOf(marker);
  if (m < 0) return null;
  const a = html.indexOf(start, m);
  const b = a < 0 ? -1 : html.indexOf(end, a + start.length);
  return a < 0 || b < 0 ? null : html.slice(a + start.length, b);
}

async function listCarrefour(): Promise<Listed[]> {
  const html = await text("https://prices.carrefour.co.il/");
  const pathLine = after(html, "const path", "=", ";") ?? "";
  const path = pathLine.trim().replace(/^['"]|['"]$/g, "");
  const list = after(html, "const files", "=", "];");
  const filesJson = list === null ? null : `${list.trim()}]`;
  if (!filesJson) throw new Error("carrefour: file list not found");
  const files: { name: string }[] = JSON.parse(filesJson);
  if (!/^[\w\-/]*$/.test(path) || path.includes("..")) throw new Error("carrefour: unexpected path");
  return files
    .filter((f) => safeName(String(f.name)))
    .map((f) => ({ name: f.name, url: `https://prices.carrefour.co.il/${path ? path + "/" : ""}${encodeURIComponent(f.name)}` }));
}

async function listHaziHinam(): Promise<Listed[]> {
  const out: Listed[] = [];
  for (const d of [israelDay(0), israelDay(-1)]) {
    for (const t of ["3", "1", "2"]) {
      for (let p = 1; p <= 6; p++) {
        let html: string;
        try {
          html = await text(`https://shop.hazi-hinam.co.il/Prices?d=${d}&t=${t}&f=null${p > 1 ? `&p=${p}` : ""}`);
        } catch {
          if (stopRequested) throw new Error("נעצר");
          break;
        }
        const rows = scanBlocks(html, "tr").map((row) => scanBlocks(row, "td"));
        let added = 0;
        for (const cells of rows) {
          if (cells.length < 6) continue;
          const name = cells[2].replace(/<[^>]+>/g, "").trim();
          const href = cells[5].match(/href=["']([^"']+)["']/)?.[1];
          if (name && href) {
            out.push({ name, url: href.startsWith("http") ? href : `https://shop.hazi-hinam.co.il${href.startsWith("/") ? "" : "/"}${href}` });
            added++;
          }
        }
        if (!added) break;
      }
    }
    if (out.some((f) => /^pricefull/i.test(f.name))) break;
  }
  return out;
}

export const COLLECT_CHAINS: Record<string, { name: string; list: () => Promise<Listed[]> }> = {
  victory: { name: "ויקטורי", list: listVictory },
  carrefour: { name: "קרפור", list: listCarrefour },
  "hazi-hinam": { name: "חצי חינם", list: listHaziHinam },
};

const sameStore = (a: string | null | undefined, b: string | null | undefined) =>
  !!a && !!b && String(Number(a)) === String(Number(b));

function latest(files: Listed[], kind: string, storeId?: string): Listed | undefined {
  return files
    .map((f) => ({ f, p: parseFileName(f.name) }))
    .filter((x) => x.p && x.p.kind === kind && (storeId === undefined || sameStore(x.p.storeId, storeId)))
    .sort((a, b) => (a.p!.stamp < b.p!.stamp ? 1 : -1))[0]?.f;
}

/** Collect one chain. `log` gets short status lines (no personal data). */
export async function collectChain(chainId: string, log: (s: string) => void): Promise<{ result: CollectResult; feedJson?: string; branches?: Branch[] }> {
  const def = COLLECT_CHAINS[chainId];
  const result: CollectResult = { chainId, chain: def.name, storeId: "", ok: false };
  try {
    const files = await def.list();
    log(`${def.name}: ${files.length} קבצים ברשימה`);
    const storesFile = latest(files, "storesfull") ?? latest(files, "stores");
    if (!storesFile) throw new Error("no stores file");
    const stores = await readStores(storesFile.url);
    const branches = physicalBranches(chainId, stores);
    const online = onlineStores(stores);
    result.candidates = online.slice(0, 5).map((s) => `${s.storeid} ${s.storename ?? ""}`.trim());
    const pick = online.find((s) => latest(files, "pricefull", s.storeid)) ?? online[0];
    if (!pick) throw new Error(`no online store among ${stores.length}`);
    result.storeId = pick.storeid;
    result.storeName = pick.storename;
    const priceFile = latest(files, "pricefull", pick.storeid);
    if (!priceFile) throw new Error(`no PriceFull for store ${pick.storeid}`);
    const ic = new ItemsCollector();
    await streamFile(priceFile.url, ic);
    const items = ic.finish();
    if (!items.length) throw new Error("PriceFull had no items");
    const prices = new Map(items.map((i) => [i[0], i[2]] as [string, number]));
    let promos: RawPromo[] = [];
    const promoFile = latest(files, "promofull", pick.storeid);
    if (promoFile) {
      try {
        const pc = new PromosCollector(prices, israelDay(0));
        await streamFile(promoFile.url, pc);
        promos = pc.finish();
      } catch (e) {
        if (stopRequested) throw e;
        log(`${def.name}: מבצעים לא נקראו (${e instanceof Error ? e.message : e})`);
      }
    }
    // Freshness = the price file's own time, so an old file never looks new.
    const updatedAt = stampToIso(parseFileName(priceFile.name)?.stamp ?? "") ?? new Date().toISOString();
    const feed = {
      v: 1, chainId, storeId: pick.storeid, updatedAt,
      fields: ["code", "name", "price", "qty", "unit", "maker", "weighted"], items,
      promoFields: ["id", "desc", "start", "end", "type", "minQty", "maxQty", "value", "minBasket", "club", "codes"], promos,
    };
    Object.assign(result, { ok: true, items: items.length, promos: promos.length, updatedAt, sourceAt: updatedAt });
    log(`${def.name}: ${items.length} מוצרים, ${promos.length} מבצעים (סניף ${pick.storeid})`);
    return { result, feedJson: JSON.stringify(feed), branches };
  } catch (e) {
    result.error = e instanceof Error ? e.message : String(e);
    log(`${def.name}: נכשל (${result.error})`);
    return { result };
  }
}

/** gzip in pieces with pauses (a 2 MB feed would otherwise stop the screen for a moment). */
async function gzipPaced(data: Uint8Array): Promise<Uint8Array> {
  const parts: Uint8Array[] = [];
  const z = new Gzip({ level: 6 }, (chunk) => parts.push(chunk));
  const pace = pacer();
  for (let i = 0; i < data.length; i += 65536) {
    z.push(data.subarray(i, i + 65536), i + 65536 >= data.length);
    await pace();
  }
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}

export async function uploadFeed(chainId: string, feedJson: string, result: CollectResult, code: string): Promise<string | true> {
  const body = await gzipPaced(strToU8(feedJson));
  const meta = encodeURIComponent(JSON.stringify({ chain: result.chain, storeId: result.storeId, storeName: result.storeName, items: result.items, promos: result.promos, sourceAt: result.sourceAt }));
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), 120_000);
  const r = await fetch(`${PROXY_BASE}/v1/feed/${chainId}.json`, {
    signal: ctl.signal,
    method: "PUT",
    headers: { "content-type": "application/octet-stream", "x-sali-upload": code, "x-sali-meta": meta },
    body: body as unknown as BodyInit,
  }).finally(() => clearTimeout(timer));
  if (r.ok) return true;
  return r.status === 401 ? "קוד החיבור שגוי" : r.status === 503 ? "קוד החיבור עוד לא הוגדר בשרת" : r.status === 422 ? "הקובץ קטן מדי – לא הועלה" : `שגיאה ${r.status}`;
}

export const collectorAvailable = true;
