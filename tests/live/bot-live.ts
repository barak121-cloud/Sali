// Live check of the assistant through the real proxy and Anthropic (decision 2026-12-20).
// Sends the same request the app sends, with a made-up basket (no personal data), and prints
// only statuses and error types. The connection code comes from the GitHub secret
// SALI_CONNECTION_CODE and is never printed.
import { readFileSync } from "node:fs";
import { BOT_MODEL, RESOLVE_SYSTEM, RESOLVE_TOOL, botContext, runBotLoop } from "../../packages/core/src/index.ts";

const PROXY = "https://sali.barak121.workers.dev";
const code = process.env.SALI_CONNECTION_CODE ?? "";
let failed = false;

let creditNoted = false;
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
  // The proxy wraps Anthropic's errors: {error:"upstream", status, type, message} (no request data).
  const err = j?.error
    ? typeof j.error === "string"
      ? [j.error, j.status, j.type, j.message].filter(Boolean).join(" ").slice(0, 300)
      : `${j.error.type}: ${j.error.message}`
    : "";
  console.log(`${label}: HTTP ${r.status} in ${Date.now() - t} ms${err ? ` · ${err}` : ""}${j?.stop_reason ? ` · stop ${j.stop_reason}` : ""}`);
  // A clear headline in the failure e-mail and the run page when the cause is the account.
  if (/credit balance/i.test(err) && !creditNoted) {
    creditNoted = true;
    console.log("::error title=Anthropic account has no credit::The code and the proxy work; Anthropic refuses every call until credits are added (console.anthropic.com → Plans & Billing).");
  }
  if (!r.ok) failed = true;
  return r.ok ? j : null;
}

// After a push, wait until Cloudflare has deployed the proxy version in this commit.
async function waitForDeploy(): Promise<any> {
  const src = readFileSync(new URL("../../services/ai-proxy/src/index.ts", import.meta.url), "utf8");
  const want = /const VERSION = "([^"]+)"/.exec(src)?.[1] ?? "";
  const until = Date.now() + 6 * 60_000;
  for (;;) {
    const h = await fetch(`${PROXY}/health`).then((r) => r.json()).catch(() => ({}));
    if (h.version === want || Date.now() > until || !process.env.WAIT_FOR_DEPLOY) {
      if (h.version !== want) console.log(`note: the proxy runs ${h.version}, this commit has ${want}`);
      return h;
    }
    await new Promise((r) => setTimeout(r, 15_000));
  }
}

async function main() {
  const h = await waitForDeploy();
  console.log(`health: version ${h.version}, key ${h.keyConfigured}, upload code ${h.uploadCodeConfigured}, feed store ${h.feedStore}`);
  if (!code) {
    console.log("SALI_CONNECTION_CODE is not set: add it under Settings → Secrets and variables → Actions.");
    process.exit(1);
  }
  const turn = (n: string) => `live-${n}-${Date.now().toString(36)}`;

  // 1. The paste-list call as the app sends it (ai.ts): forced tool, thinking off.
  const pasted = await post(
    "paste list (claude-haiku-5-5, forced tool)",
    {
      model: "claude-haiku-5-5",
      max_tokens: 2000,
      system: RESOLVE_SYSTEM,
      tools: [RESOLVE_TOOL],
      tool_choice: { type: "tool", name: RESOLVE_TOOL.name },
      thinking: { type: "disabled" },
      messages: [{ role: "user", content: JSON.stringify({ lines: [{ line: "2 חלב", candidates: [{ code: "7290000000001", name: "חלב 3% 1 ליטר" }] }] }) }],
    },
    turn("a"),
  );
  if (pasted && !(pasted.content ?? []).some((b: any) => b.type === "tool_use")) {
    console.log("  no tool answer");
    failed = true;
  }

  // 2. The assistant exactly as the app sends it.
  const basket = [
    { id: "b1", code: "7290000000001", name: "חלב 3%", qty: 2, mode: "exact" as const, addedAt: 0 },
    { id: "b2", code: "7290000000002", name: "לחם אחיד", qty: 1, mode: "any" as const, addedAt: 0 },
  ];
  const ctx = botContext({ basket, quote: null, memory: { notes: [], approvedSubs: {} }, deliveryDay: "2026-12-21", screen: "basket" });
  // Made-up tool answers, enough for the model to finish its turn.
  const fake = (name: string): unknown => {
    if (name === "find_products") return [{ code: "7290000000003", name: "עגבניות שרי 250 גרם", maker: "", chains: 3 }];
    if (name === "get_basket") return basket.map((b) => ({ item_id: b.id, name: b.name, qty: b.qty }));
    if (name === "add_item") return { ok: true, item_id: "b3" };
    return { ok: true };
  };

  // The app's own loop (packages/core/botLoop.ts), so this is exactly what the phone sends.
  async function turnOf(label: string, question: string): Promise<void> {
    const t = turn(label);
    let round = 0;
    const tools: string[] = [];
    try {
      const text = await runBotLoop({
        history: [],
        userText: question,
        context: ctx,
        send: async (body) => {
          const r = await post(`${label}, round ${++round}`, body, t);
          if (!r) throw new Error("request failed");
          return r;
        },
        run: async (name) => (tools.push(name), { result: fake(name) }),
      });
      console.log(`  tools: ${tools.join(", ") || "none"} · answered, ${text.length} characters`);
      if (!text.trim()) failed = true;
    } catch (e) {
      console.log(`  stopped: ${e instanceof Error ? e.message : e}`);
      failed = true;
    }
  }

  // 2. A read-only question, then 3. an edit: the edit case is the one that broke (2026-12-20).
  await turnOf(`assistant (${BOT_MODEL}) read`, "מה יש בסל שלי?");
  await turnOf(`assistant (${BOT_MODEL}) edit`, "תוסיף לסל 2 עגבניות שרי");
  process.exit(failed ? 1 : 0);
}

main().catch((e) => {
  console.log(`error: ${e instanceof Error ? e.message : e}`);
  process.exit(1);
});
