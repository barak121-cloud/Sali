// One assistant turn: the model asks for tools, the phone runs them, until it answers.
// Kept here (not in the app) so the rules the API enforces are tested (2026-12-20).
import { BOT_MODEL, BOT_SYSTEM, BOT_TOOLS } from "./bot.ts";

export type BotBlock =
  | { type: "text"; text: string }
  | { type: "tool_use"; id: string; name: string; input: any }
  | { type: "tool_result"; tool_use_id: string; content: string; is_error?: boolean }
  | { type: string; [k: string]: unknown };

export interface BotMessage {
  role: "user" | "assistant";
  content: string | BotBlock[];
}

export interface BotReply {
  content: BotBlock[];
  stop_reason: string;
}

export type BotSend = (request: Record<string, unknown>) => Promise<BotReply>;
export type BotToolRunner = (name: string, input: any) => Promise<{ result: unknown; error?: boolean }>;

export const BOT_MAX_ROUNDS = 8;
export const BOT_CUT_TEXT = "התשובה נקטעה באמצע. אפשר לבקש שוב, בקצרה?";
export const BOT_ROUNDS_TEXT = "עצרתי אחרי כמה צעדים. אפשר לנסח את הבקשה מחדש בקצרה?";

/** The request body for one round (what the proxy forwards). */
export function botRequest(system: string, messages: BotMessage[]): Record<string, unknown> {
  return {
    model: BOT_MODEL,
    // Sonnet 5.5 thinks by default and max_tokens covers thinking plus the answer; medium
    // effort keeps basket answers quick and cheap.
    max_tokens: 4000,
    output_config: { effort: "medium" },
    system,
    tools: BOT_TOOLS,
    messages,
  };
}

/**
 * Runs one user turn and returns the assistant's text.
 * - The system prompt (with the basket context) is built ONCE: Sonnet 5.5 rejects a request
 *   whose system prompt changed after it made a thinking block (every edit used to -> 400).
 *   Tool results tell the model what changed within the turn.
 * - The conversation must start with a user message; leading assistant messages are dropped.
 * - Assistant blocks (thinking included) go back unchanged.
 */
export async function runBotLoop(opts: {
  history: BotMessage[];
  userText: string;
  context: unknown;
  send: BotSend;
  run: BotToolRunner;
  maxRounds?: number;
}): Promise<string> {
  const start = opts.history.findIndex((m) => m.role === "user");
  const messages: BotMessage[] = [...(start < 0 ? [] : opts.history.slice(start)), { role: "user", content: opts.userText }];
  const system = `${BOT_SYSTEM}\n\nמצב נוכחי (JSON):\n${JSON.stringify(opts.context)}`;
  const rounds = opts.maxRounds ?? BOT_MAX_ROUNDS;
  for (let round = 0; round < rounds; round++) {
    const res = await opts.send(botRequest(system, messages.slice()));
    messages.push({ role: "assistant", content: res.content });
    const uses = res.content.filter((b): b is Extract<BotBlock, { type: "tool_use" }> => b.type === "tool_use" && typeof (b as any).id === "string");
    if (!uses.length || res.stop_reason !== "tool_use") {
      const text = res.content
        .filter((b): b is Extract<BotBlock, { type: "text" }> => b.type === "text" && typeof (b as any).text === "string")
        .map((b) => b.text)
        .join("\n")
        .trim();
      if (!text && res.stop_reason === "max_tokens") return BOT_CUT_TEXT;
      return text;
    }
    const results: BotBlock[] = [];
    for (const u of uses) {
      let out: { result: unknown; error?: boolean };
      try {
        out = await opts.run(u.name, u.input ?? {});
      } catch (e) {
        out = { result: String((e as Error)?.message ?? e), error: true };
      }
      results.push({ type: "tool_result", tool_use_id: u.id, content: (JSON.stringify(out.result) ?? "null").slice(0, 3500), is_error: out.error });
    }
    messages.push({ role: "user", content: results });
  }
  return BOT_ROUNDS_TEXT;
}
