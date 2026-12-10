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
