import { test } from "node:test";
import assert from "node:assert/strict";
import { dispatchPriceFeed, handle, sameSecret, type Env } from "../src/index.ts";

const env: Env = {
  ANTHROPIC_API_KEY: "sk-test",
  DEVICE_TOKENS: "phone-a,phone-b",
  ALLOWED_MODELS: "claude-haiku-5-5",
  MAX_TOKENS_CAP: "512",
};

function post(body: unknown, token = "phone-a"): Request {
  return new Request("https://proxy.test/v1/messages", {
    method: "POST",
    headers: { "content-type": "application/json", "x-sali-device": token },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
}

const ok = { model: "claude-haiku-5-5", max_tokens: 9999, messages: [{ role: "user", content: "hi" }], extra: "drop me" };

test("health works without a token and does not reveal the key", async () => {
  const res = await handle(new Request("https://proxy.test/health"), env);
  const body = await res.json();
  assert.equal(res.status, 200);
  assert.equal(body.keyConfigured, true);
  assert.ok(!JSON.stringify(body).includes("sk-test"));
});

test("unknown or missing device is refused before anything is forwarded", async () => {
  let called = false;
  const spy = async () => ((called = true), new Response("{}"));
  assert.equal((await handle(post(ok, "nope"), env, spy)).status, 401);
  assert.equal((await handle(post(ok, ""), env, spy)).status, 401);
  assert.equal((await handle(post(ok), { ...env, DEVICE_TOKENS: "" }, spy)).status, 401);
  assert.equal(called, false);
});

test("model allowlist, body checks", async () => {
  const spy = async () => new Response("{}");
  assert.equal((await handle(post({ ...ok, model: "other" }), env, spy)).status, 400);
  assert.equal((await handle(post("{not json"), env, spy)).status, 400);
  assert.equal((await handle(post({ model: "claude-haiku-5-5" }), env, spy)).status, 400);
  assert.equal((await handle(post({ ...ok, pad: "x".repeat(270000) }), env, spy)).status, 413);
});

test("forwards only allowed fields, caps max_tokens, adds the key server-side", async () => {
  let seen: { url: string; init: RequestInit } | undefined;
  const spy = async (url: string, init: RequestInit) => {
    seen = { url, init };
    return new Response(JSON.stringify({ id: "msg_1" }), { status: 200, headers: { "content-type": "application/json" } });
  };
  const res = await handle(post(ok), env, spy);
  assert.equal(res.status, 200);
  const sent = JSON.parse(String(seen!.init.body));
  assert.equal(sent.max_tokens, 512);
  assert.equal(sent.extra, undefined);
  assert.equal((seen!.init.headers as Record<string, string>)["x-api-key"], "sk-test");
});

test("sameSecret", () => {
  assert.ok(sameSecret("abc", "abc"));
  assert.ok(!sameSecret("abc", "abd"));
  assert.ok(!sameSecret("abc", "abcd"));
});

import { FeedStore } from "../src/index.ts";

function feedEnv(code?: string) {
  const mem = new Map<string, unknown>();
  const store = new FeedStore({ storage: { get: async (k: string) => mem.get(k) as any, put: async (k: string, v: unknown) => void mem.set(k, v) } });
  return {
    FEED_UPLOAD_CODE: code,
    FEEDS: { idFromName: (n: string) => n, get: () => ({ fetch: (r: Request) => store.fetch(r) }) },
  } as any;
}
import { gzipSync } from "node:zlib";
const gz = new Uint8Array(gzipSync(Buffer.from('{"v":1,"chainId":"victory","storeId":"097","items":[]}')));

test("feed upload needs the connection code; reads are public", async () => {
  const env = feedEnv("s3cret-code");
  const put = (code: string, items = 8804, sourceAt?: string) =>
    handle(new Request("https://x/v1/feed/victory.json", { method: "PUT", body: gz, headers: { "x-sali-upload": code, "x-sali-meta": encodeURIComponent(JSON.stringify({ items, storeName: "אינטרנט", sourceAt })) } }), env);
  assert.equal((await put("wrong")).status, 401);
  assert.equal((await put("s3cret-code", 12)).status, 422); // a tiny feed never replaces the shared one
  assert.equal((await put("s3cret-code", 8804, "2026-12-13T03:20:00.000Z")).status, 200);
  const idx = await (await handle(new Request("https://x/v1/feed/index.json"), env)).json();
  assert.equal(idx.stores[0].chainId, "victory");
  assert.equal(idx.stores[0].items, 8804);
  assert.equal(idx.stores[0].updatedAt, "2026-12-13T03:20:00.000Z"); // the price file's own time
  const got = await handle(new Request("https://x/v1/feed/victory.json"), env);
  assert.equal(got.status, 200);
  assert.equal(got.headers.get("content-encoding"), "gzip");
  assert.equal(got.headers.get("access-control-allow-origin"), "*");
  assert.equal(got.headers.get("x-content-type-options"), "nosniff");
});

test("feed upload refuses unknown chains, non-gzip bodies, and works only when configured", async () => {
  const env = feedEnv("c");
  const req = (path: string, body: Uint8Array) => new Request(`https://x${path}`, { method: "PUT", body, headers: { "x-sali-upload": "c" } });
  assert.equal((await handle(req("/v1/feed/shufersal.json", gz), env)).status, 404);
  assert.equal((await handle(req("/v1/feed/victory.json", new Uint8Array([1, 2, 3])), env)).status, 400);
  assert.equal((await handle(req("/v1/feed/victory.json", gz), feedEnv(undefined))).status, 503);
});

test("the app's connection code also opens the AI route", async () => {
  let forwarded = false;
  const env = { ANTHROPIC_API_KEY: "k", FEED_UPLOAD_CODE: "conn-code-123", ALLOWED_MODELS: "claude-haiku-5-5" } as any;
  const req = (dev: string) =>
    new Request("https://x/v1/messages", { method: "POST", headers: { "x-sali-device": dev, "content-type": "application/json" }, body: JSON.stringify({ model: "claude-haiku-5-5", max_tokens: 10, messages: [{ role: "user", content: "hi" }] }) });
  const fake = async () => { forwarded = true; return new Response("{}", { status: 200 }); };
  assert.equal((await handle(req("nope"), env, fake as any)).status, 401);
  assert.equal((await handle(req("conn-code-123"), env, fake as any)).status, 200);
  assert.ok(forwarded);
});

test("a gzip that claims to unpack to more than 30 MB is refused (phones unpack it in memory)", async () => {
  const env = feedEnv("c");
  const bomb = new Uint8Array(gz);
  bomb.set([0xff, 0xff, 0xff, 0x7f], bomb.length - 4);
  const res = await handle(new Request("https://x/v1/feed/victory.json", { method: "PUT", body: bomb, headers: { "x-sali-upload": "c", "x-sali-meta": encodeURIComponent(JSON.stringify({ items: 5000 })) } }), env);
  assert.equal(res.status, 413);
});

test("daily caps per device: messages (by turn id) and calls; nothing is forwarded after the cap", async () => {
  const fe = feedEnv("conn");
  const env = { ...fe, ANTHROPIC_API_KEY: "k", ALLOWED_MODELS: "claude-haiku-5-5", DAILY_MESSAGE_CAP: "2", DAILY_CALL_CAP: "5" } as any;
  let calls = 0;
  const fake = async () => { calls++; return new Response("{}", { status: 200 }); };
  const req = (turn: string) =>
    new Request("https://x/v1/messages", { method: "POST", headers: { "x-sali-device": "conn", "x-sali-turn": turn, "content-type": "application/json" }, body: JSON.stringify({ model: "claude-haiku-5-5", max_tokens: 10, messages: [{ role: "user", content: "hi" }] }) });
  // Message 1 with three tool rounds, message 2 with one: 4 calls, 2 messages.
  for (const t of ["a", "a", "a", "b"]) assert.equal((await handle(req(t), env, fake as any)).status, 200);
  assert.equal((await handle(req("c"), env, fake as any)).status, 429); // a third message
  assert.equal((await handle(req("b"), env, fake as any)).status, 200); // still message 2
  assert.equal((await handle(req("b"), env, fake as any)).status, 429); // call cap 5
  assert.equal(calls, 5);
});

test("server tools are dropped; only the app's own tools are forwarded", async () => {
  let sent: any;
  const spy = async (_: string, init: RequestInit) => { sent = JSON.parse(String(init.body)); return new Response("{}"); };
  await handle(post({ ...ok, tools: [{ name: "add_item", input_schema: { type: "object" } }, { type: "web_search_20250305", name: "web_search" }] }), env, spy);
  assert.deepEqual(sent.tools.map((t: any) => t.name), ["add_item"]);
});

test("an upload that is not this chain's feed is refused", async () => {
  const env = feedEnv("c");
  const other = new Uint8Array(gzipSync(Buffer.from('{"v":1,"chainId":"carrefour","items":[]}')));
  const res = await handle(new Request("https://x/v1/feed/victory.json", { method: "PUT", body: other, headers: { "x-sali-upload": "c", "x-sali-meta": encodeURIComponent(JSON.stringify({ items: 5000 })) } }), env);
  assert.equal(res.status, 400);
});

test("the internal cap route cannot be reached from outside", async () => {
  const env = feedEnv("c");
  assert.equal((await handle(new Request("https://x/internal/cap?h=a&cap=1", { method: "POST" }), env)).status, 404);
  assert.equal((await handle(new Request("https://x/v1/feed/../internal/cap", { method: "POST" }), env)).status, 404);
});

test("the cron starts the price-feed workflow with the GitHub token, and says so when it is missing", async () => {
  assert.equal((await dispatchPriceFeed({} as any)).status, "no-token");
  let seen: any;
  const spy = async (url: string, init: RequestInit) => { seen = { url, init }; return new Response(null, { status: 204 }); };
  const r = await dispatchPriceFeed({ GH_DISPATCH_TOKEN: "t", GH_REPO: "o/r" } as any, spy as any);
  assert.equal(r.status, 204);
  assert.equal(seen.url, "https://api.github.com/repos/o/r/actions/workflows/price-feed.yml/dispatches");
  assert.equal((seen.init.headers as any).authorization, "Bearer t");
  assert.deepEqual(JSON.parse(String(seen.init.body)), { ref: "main" });
});

test("thinking and effort pass through only with plain values", async () => {
  let sent: any;
  const spy = async (_: string, init: RequestInit) => { sent = JSON.parse(String(init.body)); return new Response("{}"); };
  await handle(post({ ...ok, thinking: { type: "adaptive", budget_tokens: 99999 }, output_config: { effort: "low", other: 1 } }), env, spy);
  assert.deepEqual(sent.thinking, { type: "adaptive" });
  assert.deepEqual(sent.output_config, { effort: "low" });
  await handle(post({ ...ok, thinking: { type: "enabled" }, output_config: { effort: "max" } }), env, spy);
  assert.equal(sent.thinking, undefined);
  assert.equal(sent.output_config, undefined);
});

test("an Anthropic error comes back as 502 with its type, never as the proxy's own 401/429", async () => {
  const up = async () => new Response(JSON.stringify({ type: "error", error: { type: "invalid_request_error", message: "thinking block changed" } }), { status: 400 });
  const res = await handle(post(ok), env, up as any);
  assert.equal(res.status, 502);
  const j = await res.json() as any;
  assert.deepEqual([j.error, j.status, j.type], ["upstream", 400, "invalid_request_error"]);
  const r401 = await handle(post(ok), env, (async () => new Response("{}", { status: 401 })) as any);
  assert.equal(r401.status, 502);
});
