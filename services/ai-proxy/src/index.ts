/**
 * Sali AI proxy (Cloudflare Worker).
 *
 * Holds the Anthropic API key so that no phone ever does. It forwards a narrow
 * subset of the Messages API, only for known devices, and stores nothing:
 * no request or response bodies are logged or persisted.
 *
 * Health check, device-token check, model allowlist, max_tokens cap, body-size limit,
 * and a daily call cap per device (rule 4), counted in the FeedStore Durable Object
 * under a hash of the token (the token itself is never stored).
 */

export interface Env {
  ANTHROPIC_API_KEY?: string; // secret
  DEVICE_TOKENS?: string; // secret, comma-separated; empty = every /v1 call is refused
  ALLOWED_MODELS?: string; // var, comma-separated
  MAX_TOKENS_CAP?: string; // var
  ALLOWED_ORIGIN?: string; // var
  FEED_UPLOAD_CODE?: string; // secret: the connection code typed once in the Android app
  FEEDS?: DurableObjectNamespaceLike; // binding: prices collected by the Android phone in Israel
  DAILY_CALL_CAP?: string; // var: Messages API calls per device per day (one bot message can take several)
  DAILY_MESSAGE_CAP?: string; // var: bot messages per device per day (rule 4), counted by the x-sali-turn header
  GH_DISPATCH_TOKEN?: string; // secret: fine-grained GitHub token, Actions read/write on the Sali repo only
  GH_REPO?: string; // var: "owner/repo" of the price feed workflow
}

// Minimal shapes so the handler can be tested without the Workers runtime types.
export interface DurableObjectNamespaceLike {
  idFromName(name: string): unknown;
  get(id: unknown): { fetch(req: Request): Promise<Response> };
}
interface StorageLike {
  get<T>(key: string): Promise<T | undefined>;
  put(key: string, value: unknown): Promise<void>;
}

/** Chains whose price files block downloads from outside Israel; the Android phone uploads them. */
export const UPLOAD_CHAINS = ["victory", "carrefour", "hazi-hinam"];
const MAX_FEED_BYTES = 1_900_000;
/** A gzip file states its unpacked size in its last 4 bytes; a feed never needs more than this. */
const MAX_FEED_UNPACKED = 30_000_000;
const MIN_FEED_ITEMS = 1000;
const DEFAULT_DAILY_CALLS = 400;
const DEFAULT_DAILY_MESSAGES = 50;

const VERSION = "0.3.1";
const ANTHROPIC_URL = "https://api.anthropic.com/v1/messages";
const ANTHROPIC_VERSION = "2023-06-01";
// A conversation with tool rounds and thinking blocks grows each round; cost is bounded by the
// daily caps and max_tokens, not by this limit.
const MAX_BODY_BYTES = 256 * 1024;
const FORWARDED_FIELDS = ["model", "max_tokens", "system", "messages", "tools", "tool_choice", "stop_sequences", "thinking", "output_config"];
const THINKING_TYPES = ["adaptive", "between_tools", "disabled"];
const EFFORTS = ["low", "medium", "high"];

type FetchLike = (input: string, init: RequestInit) => Promise<Response>;

function list(v: string | undefined): string[] {
  return (v ?? "").split(",").map((s) => s.trim()).filter(Boolean);
}

/** Compare without stopping at the first different character. */
export function sameSecret(a: string, b: string): boolean {
  let diff = a.length ^ b.length;
  const n = Math.max(a.length, b.length);
  for (let i = 0; i < n; i++) diff |= (a.charCodeAt(i) || 0) ^ (b.charCodeAt(i) || 0);
  return diff === 0;
}

function json(status: number, body: unknown, env: Env): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", "x-content-type-options": "nosniff", ...cors(env) } });
}

async function tokenHash(token: string): Promise<string> {
  const d = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`sali-cap:${token}`));
  return [...new Uint8Array(d)].slice(0, 8).map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** One more call for this device today; false when the daily cap is reached. */
async function underDailyCap(env: Env, token: string, turn: string): Promise<boolean> {
  if (!env.FEEDS) return true; // no store bound (tests, first deploy): the spend cap in the Anthropic console still holds
  const q = new URLSearchParams({
    h: await tokenHash(token),
    t: turn.slice(0, 40),
    calls: String(Number(env.DAILY_CALL_CAP || DEFAULT_DAILY_CALLS)),
    msgs: String(Number(env.DAILY_MESSAGE_CAP || DEFAULT_DAILY_MESSAGES)),
  });
  const stub = env.FEEDS.get(env.FEEDS.idFromName("caps"));
  const res = await stub.fetch(new Request(`https://internal/internal/cap?${q}`, { method: "POST" }));
  return res.status === 200;
}

/** Only the app's own tools: Anthropic server tools (web search, code execution…) cost extra. */
function customToolsOnly(tools: unknown): unknown {
  if (!Array.isArray(tools)) return tools;
  return tools.filter((t) => t && typeof t === "object" && (!("type" in t) || (t as { type?: string }).type === "custom"));
}

/** The first bytes of an uploaded feed, unpacked: must be this chain's compact feed. */
async function feedLooksRight(buf: ArrayBuffer, chain: string): Promise<boolean> {
  try {
    const reader = new Blob([buf]).stream().pipeThrough(new DecompressionStream("gzip")).getReader();
    const dec = new TextDecoder();
    let head = "";
    while (head.length < 64) {
      const { value, done } = await reader.read();
      if (done) break;
      head += dec.decode(value, { stream: true });
    }
    void reader.cancel().catch(() => {});
    return head.startsWith(`{"v":1,"chainId":${JSON.stringify(chain)}`);
  } catch {
    return false;
  }
}

function cors(env: Env): Record<string, string> {
  return {
    "access-control-allow-origin": env.ALLOWED_ORIGIN || "*",
    "access-control-allow-headers": "content-type, x-sali-device, x-sali-upload, x-sali-meta, x-sali-turn",
    "access-control-allow-methods": "POST, GET, PUT, OPTIONS",
  };
}

export async function handle(req: Request, env: Env, doFetch: FetchLike = fetch): Promise<Response> {
  const url = new URL(req.url);

  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: cors(env) });
  if (req.method === "GET" && url.pathname === "/health") {
    let lastDispatch: unknown = null;
    try {
      if (env.FEEDS) lastDispatch = await (await env.FEEDS.get(env.FEEDS.idFromName("feeds")).fetch(new Request("https://internal/internal/dispatch"))).json();
    } catch {
      /* health stays up even if the store does not answer */
    }
    return json(200, {
      ok: true, version: VERSION, keyConfigured: Boolean(env.ANTHROPIC_API_KEY),
      feedStore: Boolean(env.FEEDS), uploadCodeConfigured: Boolean(env.FEED_UPLOAD_CODE),
      dispatchConfigured: Boolean(env.GH_DISPATCH_TOKEN), lastDispatch,
    }, env);
  }
  if (url.pathname.startsWith("/v1/feed/")) return feedRoute(req, url, env);
  if (!(req.method === "POST" && url.pathname === "/v1/messages")) return json(404, { error: "not_found" }, env);

  const token = req.headers.get("x-sali-device") ?? "";
  // The connection code typed once in the app (FEED_UPLOAD_CODE) also counts as a device token.
  const known = [...list(env.DEVICE_TOKENS), ...(env.FEED_UPLOAD_CODE ? [env.FEED_UPLOAD_CODE] : [])];
  if (!token || !known.some((t) => sameSecret(t, token))) return json(401, { error: "unknown_device" }, env);
  if (!env.ANTHROPIC_API_KEY) return json(503, { error: "not_configured" }, env);

  if (Number(req.headers.get("content-length") || 0) > MAX_BODY_BYTES) return json(413, { error: "too_large" }, env);
  const raw = await req.text();
  if (new TextEncoder().encode(raw).length > MAX_BODY_BYTES) return json(413, { error: "too_large" }, env);

  let body: Record<string, unknown>;
  try {
    body = JSON.parse(raw);
  } catch {
    return json(400, { error: "bad_json" }, env);
  }

  const models = list(env.ALLOWED_MODELS);
  if (typeof body.model !== "string" || !models.includes(body.model)) return json(400, { error: "model_not_allowed" }, env);

  const cap = Number(env.MAX_TOKENS_CAP || 2048);
  const forwarded: Record<string, unknown> = {};
  for (const k of FORWARDED_FIELDS) if (k in body) forwarded[k] = body[k];
  forwarded.max_tokens = Math.min(Number(body.max_tokens) || cap, cap);
  if ("tools" in forwarded) forwarded.tools = customToolsOnly(forwarded.tools);
  // Thinking and effort: only the plain settings, so a device cannot raise cost beyond "high".
  if ("thinking" in forwarded) {
    const t = forwarded.thinking as { type?: string } | null;
    if (!t || typeof t !== "object" || !THINKING_TYPES.includes(String(t.type))) delete forwarded.thinking;
    else forwarded.thinking = { type: t.type };
  }
  if ("output_config" in forwarded) {
    const e = (forwarded.output_config as { effort?: string } | null)?.effort;
    if (e && EFFORTS.includes(e)) forwarded.output_config = { effort: e };
    else delete forwarded.output_config;
  }
  if (!Array.isArray(forwarded.messages)) return json(400, { error: "messages_required" }, env);
  const turn = req.headers.get("x-sali-turn") || `call-${Date.now()}-${Math.random()}`;
  let allowed: boolean;
  try {
    allowed = await underDailyCap(env, token, turn);
  } catch {
    return json(503, { error: "cap_store_unavailable" }, env);
  }
  if (!allowed) return json(429, { error: "daily_cap" }, env);

  const upstream = await doFetch(ANTHROPIC_URL, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-api-key": env.ANTHROPIC_API_KEY,
      "anthropic-version": ANTHROPIC_VERSION,
    },
    body: JSON.stringify(forwarded),
  });
  if (!upstream.ok) {
    // Anthropic's own errors go back as 502 with their type and message, so the app never takes
    // an upstream 401 or 429 for its own "wrong code" or "daily cap" (no request body is kept).
    let type = "";
    let message = "";
    try {
      const j = (await upstream.json()) as { error?: { type?: string; message?: string } };
      type = j.error?.type ?? "";
      message = (j.error?.message ?? "").slice(0, 300);
    } catch {
      /* not JSON */
    }
    return json(502, { error: "upstream", status: upstream.status, type, message }, env);
  }
  return new Response(upstream.body, {
    status: upstream.status,
    headers: { "content-type": upstream.headers.get("content-type") ?? "application/json", "x-content-type-options": "nosniff", ...cors(env) },
  });
}

/** Public read of uploaded price feeds; upload only with the connection code. */
async function feedRoute(req: Request, url: URL, env: Env): Promise<Response> {
  if (!env.FEEDS) return json(503, { error: "feed_store_missing" }, env);
  // /internal/* exists only inside the Durable Object; nothing outside reaches it.
  if (req.method === "PUT") {
    if (!env.FEED_UPLOAD_CODE) return json(503, { error: "upload_not_configured" }, env);
    const code = req.headers.get("x-sali-upload") ?? "";
    if (!sameSecret(code, env.FEED_UPLOAD_CODE)) return json(401, { error: "bad_code" }, env);
  } else if (req.method !== "GET") return json(405, { error: "method" }, env);
  const stub = env.FEEDS.get(env.FEEDS.idFromName("feeds"));
  const res = await stub.fetch(req);
  const headers = new Headers(res.headers);
  headers.set("x-content-type-options", "nosniff");
  for (const [k, v] of Object.entries(cors(env))) headers.set(k, v);
  return new Response(res.body, { status: res.status, headers });
}

/** Durable Object (SQLite storage, free plan) holding one gzipped compact feed per chain. */
export class FeedStore {
  private ctx: { storage: StorageLike };
  constructor(ctx: { storage: StorageLike }) {
    this.ctx = ctx;
  }

  async fetch(req: Request): Promise<Response> {
    const url = new URL(req.url);
    const st = this.ctx.storage;
    if (url.pathname === "/internal/dispatch") {
      if (req.method === "POST") {
        await st.put("dispatch", await req.json());
        return new Response("{}");
      }
      return new Response(JSON.stringify((await st.get("dispatch")) ?? null), { headers: { "content-type": "application/json" } });
    }
    if (req.method === "POST" && url.pathname === "/internal/cap") {
      // Daily calls per device hash; yesterday's counts are dropped on the first call of a new day.
      // A new turn id = a new bot message; calls with the same id are the tool rounds of one message.
      const day = new Date().toISOString().slice(0, 10);
      const h = (url.searchParams.get("h") ?? "").slice(0, 32);
      const turn = (url.searchParams.get("t") ?? "").slice(0, 40);
      const callCap = Number(url.searchParams.get("calls")) || DEFAULT_DAILY_CALLS;
      const msgCap = Number(url.searchParams.get("msgs")) || DEFAULT_DAILY_MESSAGES;
      type Count = { calls: number; msgs: number; last: string };
      const cur = (await st.get<{ day: string; n: Record<string, Count> }>("caps2")) ?? { day, n: {} };
      const counts = cur.day === day ? cur.n : {};
      const c = counts[h] ?? { calls: 0, msgs: 0, last: "" };
      const newMsg = !turn || turn !== c.last;
      if (c.calls >= callCap || (newMsg && c.msgs >= msgCap)) return new Response('{"error":"daily_cap"}', { status: 429 });
      counts[h] = { calls: c.calls + 1, msgs: c.msgs + (newMsg ? 1 : 0), last: turn };
      await st.put("caps2", { day, n: counts });
      return new Response("{}", { status: 200 });
    }
    if (req.method === "GET" && url.pathname === "/v1/feed/index.json") {
      const stores = (await st.get<object[]>("index")) ?? [];
      return new Response(JSON.stringify({ v: 1, stores }), { headers: { "content-type": "application/json", "cache-control": "public, max-age=300" } });
    }
    const m = url.pathname.match(/^\/v1\/feed\/([a-z-]+)\.json$/);
    if (!m || !UPLOAD_CHAINS.includes(m[1])) return new Response('{"error":"not_found"}', { status: 404 });
    const chain = m[1];
    if (req.method === "GET") {
      const body = await st.get<ArrayBuffer>(`feed:${chain}`);
      if (!body) return new Response('{"error":"not_found"}', { status: 404 });
      return new Response(body, { headers: { "content-type": "application/json", "content-encoding": "gzip", "cache-control": "public, max-age=300" } });
    }
    // PUT (already authorised by the Worker): gzipped compact feed + small metadata header.
    const buf = await req.arrayBuffer();
    const u8 = new Uint8Array(buf);
    if (buf.byteLength > MAX_FEED_BYTES) return new Response('{"error":"too_large"}', { status: 413 });
    if (u8.length < 18 || u8[0] !== 0x1f || u8[1] !== 0x8b) return new Response('{"error":"not_gzip"}', { status: 400 });
    // Phones unpack this file in memory: refuse anything that says it unpacks to more than 30 MB.
    const n = u8.length;
    const unpacked = (u8[n - 4] | (u8[n - 3] << 8) | (u8[n - 2] << 16) | (u8[n - 1] << 24)) >>> 0;
    if (unpacked > MAX_FEED_UNPACKED) return new Response('{"error":"too_large_unpacked"}', { status: 413 });
    if (!(await feedLooksRight(buf, chain))) return new Response('{"error":"not_a_feed"}', { status: 400 });
    let meta: Record<string, unknown> = {};
    try {
      meta = JSON.parse(decodeURIComponent(req.headers.get("x-sali-meta") ?? "%7B%7D"));
    } catch {
      /* metadata is optional */
    }
    // A tiny file is a broken download or the wrong store: never let it replace the shared feed.
    const items = Number(meta.items) || 0;
    if (items < MIN_FEED_ITEMS) return new Response(JSON.stringify({ error: "too_few_items", items }), { status: 422 });
    // Freshness is the price file's own time when the phone sends it (not later than now).
    const src = typeof meta.sourceAt === "string" ? Date.parse(meta.sourceAt) : NaN;
    const updatedAt = Number.isFinite(src) && src <= Date.now() + 5 * 60_000 ? new Date(src).toISOString() : new Date().toISOString();
    const entry = {
      chainId: chain,
      chain: String(meta.chain ?? chain).slice(0, 30),
      storeId: String(meta.storeId ?? "").slice(0, 10),
      storeName: String(meta.storeName ?? "").slice(0, 60),
      items,
      promos: Number(meta.promos) || 0,
      ok: true,
      updatedAt,
      uploadedAt: new Date().toISOString(),
      source: "android",
    };
    await st.put(`feed:${chain}`, buf);
    const index = ((await st.get<{ chainId: string }[]>("index")) ?? []).filter((s) => s.chainId !== chain);
    index.push(entry);
    await st.put("index", index);
    return new Response(JSON.stringify({ ok: true, ...entry }), { headers: { "content-type": "application/json" } });
  }
}

/** GitHub's own schedule never fired for this repository (Dec 2026), so Cloudflare's cron starts
 * the price-feed workflow instead (decision 2026-12-14). Needs GH_DISPATCH_TOKEN. */
export async function dispatchPriceFeed(env: Env, doFetch: FetchLike = fetch): Promise<{ at: string; status: number | string }> {
  const at = new Date().toISOString();
  if (!env.GH_DISPATCH_TOKEN) return { at, status: "no-token" };
  const repo = env.GH_REPO || "barak121-cloud/Sali";
  try {
    const r = await doFetch(`https://api.github.com/repos/${repo}/actions/workflows/price-feed.yml/dispatches`, {
      method: "POST",
      headers: {
        authorization: `Bearer ${env.GH_DISPATCH_TOKEN}`,
        accept: "application/vnd.github+json",
        "x-github-api-version": "2022-11-28",
        "user-agent": "sali-proxy",
        "content-type": "application/json",
      },
      body: JSON.stringify({ ref: "main" }),
    });
    return { at, status: r.status };
  } catch (e) {
    return { at, status: e instanceof Error ? e.message.slice(0, 80) : "error" };
  }
}

export default {
  fetch(req: Request, env: Env): Promise<Response> {
    return handle(req, env);
  },
  async scheduled(_event: unknown, env: Env): Promise<void> {
    const res = await dispatchPriceFeed(env);
    if (env.FEEDS) {
      await env.FEEDS.get(env.FEEDS.idFromName("feeds")).fetch(new Request("https://internal/internal/dispatch", { method: "POST", body: JSON.stringify(res) }));
    }
  },
};
