import { test } from "node:test";
import assert from "node:assert/strict";
import { handle, sameSecret, type Env } from "../src/index.ts";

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
  assert.equal((await handle(post({ ...ok, pad: "x".repeat(70000) }), env, spy)).status, 413);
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
const gz = new Uint8Array(gzipSync(Buffer.from('{"v":1}')));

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

test("daily cap per device: the next call after the cap is refused and nothing is forwarded", async () => {
  const fe = feedEnv("conn");
  const env = { ...fe, ANTHROPIC_API_KEY: "k", ALLOWED_MODELS: "claude-haiku-5-5", DAILY_CALL_CAP: "2" } as any;
  let calls = 0;
  const fake = async () => { calls++; return new Response("{}", { status: 200 }); };
  const req = (dev: string) =>
    new Request("https://x/v1/messages", { method: "POST", headers: { "x-sali-device": dev, "content-type": "application/json" }, body: JSON.stringify({ model: "claude-haiku-5-5", max_tokens: 10, messages: [{ role: "user", content: "hi" }] }) });
  assert.equal((await handle(req("conn"), env, fake as any)).status, 200);
  assert.equal((await handle(req("conn"), env, fake as any)).status, 200);
  assert.equal((await handle(req("conn"), env, fake as any)).status, 429);
  assert.equal(calls, 2);
});

test("the internal cap route cannot be reached from outside", async () => {
  const env = feedEnv("c");
  assert.equal((await handle(new Request("https://x/internal/cap?h=a&cap=1", { method: "POST" }), env)).status, 404);
  assert.equal((await handle(new Request("https://x/v1/feed/../internal/cap", { method: "POST" }), env)).status, 404);
});
