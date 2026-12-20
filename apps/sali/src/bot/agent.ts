// The assistant's loop: the model asks for tools, the phone runs them, until it answers.
// Every request goes through Sali's proxy with the connection code (rule 4, BOT-9).
import { BOT_MODEL, BOT_SYSTEM, BOT_TOOLS } from "@sali/core";
import { BotUnavailable, connectionCode, errorDetail } from "./ai";

const PROXY = "https://sali.barak121.workers.dev";
const MAX_ROUNDS = 8;
const TIMEOUT_MS = 30_000;

type Block = { type: "text"; text: string } | { type: "tool_use"; id: string; name: string; input: any } | { type: "tool_result"; tool_use_id: string; content: string; is_error?: boolean };
export interface ApiMessage {
  role: "user" | "assistant";
  content: string | Block[];
}

export type ToolRunner = (name: string, input: any) => Promise<{ result: unknown; error?: boolean }>;

async function call(messages: ApiMessage[], context: unknown, turn: string): Promise<{ content: Block[]; stop_reason: string }> {
  const code = await connectionCode();
  if (!code) throw new BotUnavailable("no-code");
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), TIMEOUT_MS);
  try {
    const r = await fetch(`${PROXY}/v1/messages`, {
      method: "POST",
      signal: ctl.signal,
      // x-sali-turn: one id per user message, so the proxy counts messages, not calls (rule 4).
      headers: { "content-type": "application/json", "x-sali-device": code, "x-sali-turn": turn },
      body: JSON.stringify({
        model: BOT_MODEL,
        max_tokens: 1500,
        system: `${BOT_SYSTEM}\n\nמצב נוכחי (JSON):\n${JSON.stringify(context)}`,
        tools: BOT_TOOLS,
        messages,
      }),
    });
    if (r.status === 401) throw new BotUnavailable("bad-code");
    if (r.status === 503) throw new BotUnavailable("no-key");
    if (r.status === 429) throw new BotUnavailable("cap");
    if (!r.ok) throw new BotUnavailable(`status-${r.status}`, await errorDetail(r));
    return await r.json();
  } catch (e) {
    if (e instanceof BotUnavailable) throw e;
    throw new BotUnavailable("network");
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Runs one user turn. `history` holds earlier turns as plain text; tools run through `run`.
 * Returns the assistant's text. `contextFor` is re-read each round so the model sees the
 * basket after its own changes.
 */
export async function runTurn(history: ApiMessage[], userText: string, contextFor: () => unknown, run: ToolRunner): Promise<string> {
  const messages: ApiMessage[] = [...history, { role: "user", content: userText }];
  const turn = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
  for (let round = 0; round < MAX_ROUNDS; round++) {
    const res = await call(messages, contextFor(), turn);
    messages.push({ role: "assistant", content: res.content });
    const uses = res.content.filter((b): b is Extract<Block, { type: "tool_use" }> => b.type === "tool_use");
    if (!uses.length || res.stop_reason !== "tool_use") {
      return res.content.filter((b): b is Extract<Block, { type: "text" }> => b.type === "text").map((b) => b.text).join("\n").trim();
    }
    const results: Block[] = [];
    for (const u of uses) {
      let out: { result: unknown; error?: boolean };
      try {
        out = await run(u.name, u.input ?? {});
      } catch (e) {
        out = { result: String((e as Error).message ?? e), error: true };
      }
      results.push({ type: "tool_result", tool_use_id: u.id, content: JSON.stringify(out.result).slice(0, 3500), is_error: out.error });
    }
    messages.push({ role: "user", content: results });
  }
  return "עצרתי אחרי כמה צעדים. אפשר לנסח את הבקשה מחדש בקצרה?";
}

export function unavailableText(reason: string, detail = ""): string {
  if (reason === "no-code") return "הבוט צריך קוד חיבור. מזינים אותו בהגדרות, בשדה \"קוד חיבור (מחירים ובוט)\".";
  if (reason === "bad-code") return "קוד החיבור שגוי. בודקים אותו בהגדרות.";
  if (reason === "no-key") return "הבוט עוד לא הוגדר בשרת.";
  if (reason === "cap") return "הגעת לתקרת ההודעות להיום. אפשר להמשיך מחר, וכל השאר באפליקציה עובד.";
  if (reason === "network") return "אין חיבור לשרת כרגע. כל השאר באפליקציה עובד; אפשר לנסות שוב.";
  // Show the server's reason, so a problem can be told apart from another (2026-12-20).
  const code = reason.startsWith("status-") ? reason.slice(7) : reason;
  return `הבוט לא זמין כרגע (שגיאה ${code}${detail ? `: ${detail}` : ""}). כל השאר באפליקציה עובד.`;
}
