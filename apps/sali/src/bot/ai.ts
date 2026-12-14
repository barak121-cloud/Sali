// AI calls go only through Sali's proxy, with the connection code; the API key never
// reaches the phone (rule 4). Payloads hold the list text, candidate products and basket
// names only (rule 5).
import { RESOLVE_SYSTEM, RESOLVE_TOOL } from "@sali/core";
import { getConnectionCode } from "@/storage/secret";

const PROXY = "https://sali.barak121.workers.dev";

export async function connectionCode(): Promise<string> {
  return getConnectionCode();
}

export class BotUnavailable extends Error {}

export async function resolveWithBot(payload: unknown): Promise<unknown> {
  const code = await connectionCode();
  if (!code) throw new BotUnavailable("no-code");
  const r = await fetch(`${PROXY}/v1/messages`, {
    method: "POST",
    headers: { "content-type": "application/json", "x-sali-device": code, "x-sali-turn": `list-${Date.now().toString(36)}` },
    body: JSON.stringify({
      model: "claude-haiku-5-5",
      max_tokens: 2000,
      system: RESOLVE_SYSTEM,
      tools: [RESOLVE_TOOL],
      tool_choice: { type: "tool", name: RESOLVE_TOOL.name },
      messages: [{ role: "user", content: JSON.stringify(payload) }],
    }),
  });
  if (r.status === 401) throw new BotUnavailable("bad-code");
  if (r.status === 503) throw new BotUnavailable("no-key");
  if (r.status === 429) throw new BotUnavailable("cap");
  if (!r.ok) throw new BotUnavailable(`status-${r.status}`);
  const j = await r.json();
  const block = (j.content ?? []).find((b: { type: string }) => b.type === "tool_use");
  if (!block) throw new BotUnavailable("no-tool");
  return block.input;
}
