// Live check of the assistant through the real proxy and Anthropic (decision 2026-12-20).
// Sends the same request the app sends, with a made-up basket (no personal data), and prints
// only statuses and error types. The connection code comes from the GitHub secret
// SALI_CONNECTION_CODE and is never printed.
import { BOT_MODEL, BOT_SYSTEM, BOT_TOOLS, botContext } from "../../packages/core/src/index.ts";

const PROXY = "https://sali.barak121.workers.dev";
const code = process.env.SALI_CONNECTION_CODE ?? "";
let failed = false;

async function post(label: string, body: unknown, turn: string): Promise<any> {
  const t = Date.now();
  const r = await fetch(`${PROXY}/v1/messages`, {
    method: "POST",
    headers: { "content-type": "application/json", "x-sali-device": code, "x-sali-turn": turn },
    body: JSON.stringify(body),
  });
  const text = await r.text();
  let j: any = null;
  try {
    j = JSON.parse(text);
  } catch {
    /* not JSON */
  }
  const err = j?.error ? (typeof j.error === "string" ? j.error : `${j.error.type}: ${j.error.message}`) : "";
  console.log(`${label}: HTTP ${r.status} in ${Date.now() - t} ms${err ? ` · ${err}` : ""}${j?.stop_reason ? ` · stop ${j.stop_reason}` : ""}`);
  if (!r.ok) failed = true;
  return r.ok ? j : null;
}

async function main() {
  const h = await fetch(`${PROXY}/health`).then((r) => r.json());
  console.log(`health: version ${h.version}, key ${h.keyConfigured}, upload code ${h.uploadCodeConfigured}, feed store ${h.feedStore}`);
  if (!code) {
    console.log("SALI_CONNECTION_CODE is not set: add it under Settings → Secrets and variables → Actions.");
    process.exit(1);
  }
  const turn = (n: string) => `live-${n}-${Date.now().toString(36)}`;

  // 1. The paste-list model, no tools.
  await post("haiku, plain", { model: "claude-haiku-5-5", max_tokens: 20, messages: [{ role: "user", content: "תענה במילה אחת: שלום" }] }, turn("a"));

  // 2. The assistant exactly as the app sends it.
  const basket = [
    { id: "b1", code: "7290000000001", name: "חלב 3%", qty: 2, mode: "exact" as const, addedAt: 0 },
    { id: "b2", code: "7290000000002", name: "לחם אחיד", qty: 1, mode: "any" as const, addedAt: 0 },
  ];
  const ctx = botContext({ basket, quote: null, memory: { notes: [], approvedSubs: {} }, deliveryDay: "2026-12-21", screen: "basket" });
  const base = { model: BOT_MODEL, max_tokens: 1500, system: `${BOT_SYSTEM}\n\nמצב נוכחי (JSON):\n${JSON.stringify(ctx)}`, tools: BOT_TOOLS };
  const t2 = turn("b");
  const messages: any[] = [{ role: "user", content: "מה יש בסל שלי?" }];
  const r1 = await post(`assistant (${BOT_MODEL}), first call`, { ...base, messages }, t2);
  const uses = (r1?.content ?? []).filter((b: any) => b.type === "tool_use");
  if (r1 && uses.length) {
    messages.push({ role: "assistant", content: r1.content });
    messages.push({
      role: "user",
      content: uses.map((u: any) => ({ type: "tool_result", tool_use_id: u.id, content: JSON.stringify(basket.map((b) => ({ item_id: b.id, name: b.name, qty: b.qty }))) })),
    });
    console.log(`  tools asked: ${uses.map((u: any) => u.name).join(", ")}`);
    await post("assistant, after tool results", { ...base, messages }, t2);
  }
  process.exit(failed ? 1 : 0);
}

main().catch((e) => {
  console.log(`error: ${e instanceof Error ? e.message : e}`);
  process.exit(1);
});
