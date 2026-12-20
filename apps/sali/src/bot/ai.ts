// AI calls go only through Sali's proxy, with the connection code; the API key never
// reaches the phone (rule 4). Payloads hold the list text, candidate products and basket
// names only (rule 5).
import { RESOLVE_SYSTEM, RESOLVE_TOOL } from "@sali/core";
import { getConnectionCode } from "@/storage/secret";

const PROXY = "https://sali.barak121.workers.dev";

export async function connectionCode(): Promise<string> {
  return getConnectionCode();
}

/** message = the reason ("no-code", "status-404"…); detail = what the server said, short and
 * without any personal data (an error type and message from the proxy or from Anthropic). */
export class BotUnavailable extends Error {
  detail: string;
  constructor(reason: string, detail = "") {
    super(reason);
    this.detail = detail;
  }
}

/** The error the proxy or Anthropic returned, in one short line. */
export async function errorDetail(r: Response): Promise<string> {
  try {
    const t = (await r.text()).slice(0, 2000);
    const j = JSON.parse(t) as { error?: string | { type?: string; message?: string } };
    const e = j.error;
    if (typeof e === "string") {
      // The proxy wraps Anthropic's errors: {error:"upstream", status, type, message}.
      const u = j as { status?: number; type?: string; message?: string };
      if (e === "upstream") return `${u.status ?? ""} ${u.type ?? ""}${u.message ? `: ${u.message}` : ""}`.trim().slice(0, 140);
      return e.slice(0, 80);
    }
    if (e && typeof e === "object") return `${e.type ?? ""}${e.message ? `: ${e.message}` : ""}`.slice(0, 120);
    return "";
  } catch {
    return "";
  }
}

export async function resolveWithBot(payload: unknown): Promise<unknown> {
  const code = await connectionCode();
  if (!code) throw new BotUnavailable("no-code");
  // A time limit for the whole answer, body included; the list falls back to local rules.
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), 45_000);
  try {
  const r = await fetch(`${PROXY}/v1/messages`, {
    method: "POST",
    signal: ctl.signal,
    headers: { "content-type": "application/json", "x-sali-device": code, "x-sali-turn": `list-${Date.now().toString(36)}` },
    body: JSON.stringify({
      model: "claude-haiku-5-5",
      max_tokens: 2000,
      system: RESOLVE_SYSTEM,
      tools: [RESOLVE_TOOL],
      tool_choice: { type: "tool", name: RESOLVE_TOOL.name },
      // Haiku 5.5 thinks by default, and a forced tool choice needs thinking off.
      thinking: { type: "disabled" },
      messages: [{ role: "user", content: JSON.stringify(payload) }],
    }),
  });
  if (r.status === 401) throw new BotUnavailable("bad-code");
  if (r.status === 503) throw new BotUnavailable("no-key");
  if (r.status === 429) throw new BotUnavailable("cap");
  if (!r.ok) throw new BotUnavailable(`status-${r.status}`, await errorDetail(r));
  const j = await r.json();
  return toolInput(j);
  } catch (e) {
    if (e instanceof BotUnavailable) throw e;
    throw new BotUnavailable("network");
  } finally {
    clearTimeout(timer);
  }
}

function toolInput(j: { content?: { type: string; input?: unknown }[] }): unknown {
  const block = (j.content ?? []).find((b: { type: string }) => b.type === "tool_use");
  if (!block) throw new BotUnavailable("no-tool");
  return block.input;
}
