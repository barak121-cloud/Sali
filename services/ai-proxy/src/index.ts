/**
 * Sali AI proxy (Cloudflare Worker).
 *
 * Holds the Anthropic API key so that no phone ever does. It forwards a narrow
 * subset of the Messages API, only for known devices, and stores nothing:
 * no request or response bodies are logged or persisted.
 *
 * Phase-1 scope (setup): health check, device-token check, model allowlist,
 * max_tokens cap, body-size limit. The daily per-device cap (KV) lands in M6.
 */

export interface Env {
  ANTHROPIC_API_KEY?: string; // secret
  DEVICE_TOKENS?: string; // secret, comma-separated; empty = every /v1 call is refused
  ALLOWED_MODELS?: string; // var, comma-separated
  MAX_TOKENS_CAP?: string; // var
  ALLOWED_ORIGIN?: string; // var
}

const VERSION = "0.1.0";
const ANTHROPIC_URL = "https://api.anthropic.com/v1/messages";
const ANTHROPIC_VERSION = "2023-06-01";
const MAX_BODY_BYTES = 64 * 1024;
const FORWARDED_FIELDS = ["model", "max_tokens", "system", "messages", "tools", "tool_choice", "temperature", "stop_sequences"];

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
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", ...cors(env) } });
}

function cors(env: Env): Record<string, string> {
  return {
    "access-control-allow-origin": env.ALLOWED_ORIGIN || "*",
    "access-control-allow-headers": "content-type, x-sali-device",
    "access-control-allow-methods": "POST, GET, OPTIONS",
  };
}

export async function handle(req: Request, env: Env, doFetch: FetchLike = fetch): Promise<Response> {
  const url = new URL(req.url);

  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: cors(env) });
  if (req.method === "GET" && url.pathname === "/health") {
    return json(200, { ok: true, version: VERSION, keyConfigured: Boolean(env.ANTHROPIC_API_KEY) }, env);
  }
  if (!(req.method === "POST" && url.pathname === "/v1/messages")) return json(404, { error: "not_found" }, env);

  const token = req.headers.get("x-sali-device") ?? "";
  const known = list(env.DEVICE_TOKENS);
  if (!token || !known.some((t) => sameSecret(t, token))) return json(401, { error: "unknown_device" }, env);
  if (!env.ANTHROPIC_API_KEY) return json(503, { error: "not_configured" }, env);

  const raw = await req.text();
  if (raw.length > MAX_BODY_BYTES) return json(413, { error: "too_large" }, env);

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
  if (!Array.isArray(forwarded.messages)) return json(400, { error: "messages_required" }, env);

  const upstream = await doFetch(ANTHROPIC_URL, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      "x-api-key": env.ANTHROPIC_API_KEY,
      "anthropic-version": ANTHROPIC_VERSION,
    },
    body: JSON.stringify(forwarded),
  });
  return new Response(upstream.body, {
    status: upstream.status,
    headers: { "content-type": upstream.headers.get("content-type") ?? "application/json", ...cors(env) },
  });
}

export default {
  fetch(req: Request, env: Env): Promise<Response> {
    return handle(req, env);
  },
};
