// The assistant's loop (packages/core/botLoop.ts) over Sali's proxy, with the connection code
// (rule 4, BOT-9).
import { runBotLoop, type BotMessage, type BotReply, type BotToolRunner } from "@sali/core";
import { BotUnavailable, connectionCode, errorDetail } from "./ai";

const PROXY = "https://sali.barak121.workers.dev";
// One round with thinking and tools takes a few seconds; leave room for a slow network.
const TIMEOUT_MS = 45_000;

export type ApiMessage = BotMessage;
export type ToolRunner = BotToolRunner;

async function send(body: Record<string, unknown>, turn: string): Promise<BotReply> {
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
      body: JSON.stringify(body),
    });
    // The proxy's own answers; Anthropic's errors arrive as 502 with their type and message.
    if (r.status === 401) throw new BotUnavailable("bad-code");
    if (r.status === 503) {
      const d = await errorDetail(r);
      throw new BotUnavailable(d === "not_configured" ? "no-key" : "status-503", d);
    }
    if (r.status === 429) throw new BotUnavailable("cap");
    if (!r.ok) throw new BotUnavailable(`status-${r.status}`, await errorDetail(r));
    const j = (await r.json()) as BotReply;
    if (!Array.isArray(j?.content)) throw new BotUnavailable("status-bad-reply");
    return j;
  } catch (e) {
    if (e instanceof BotUnavailable) throw e;
    throw new BotUnavailable(ctl.signal.aborted ? "timeout" : "network");
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Runs one user turn. `history` holds earlier turns as plain text; tools run through `run`.
 * The context is read once, at the start of the turn (see runBotLoop).
 */
export async function runTurn(history: ApiMessage[], userText: string, contextFor: () => unknown, run: ToolRunner): Promise<string> {
  const turn = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
  return runBotLoop({ history, userText, context: contextFor(), send: (body) => send(body, turn), run });
}

export function unavailableText(reason: string, detail = ""): string {
  if (reason === "no-code") return "הבוט צריך קוד חיבור. מזינים אותו בהגדרות, בשדה \"קוד חיבור (מחירים ובוט)\".";
  if (reason === "bad-code") return "קוד החיבור שגוי. בודקים אותו בהגדרות.";
  if (reason === "no-key") return "הבוט עוד לא הוגדר בשרת.";
  // Anthropic's own account answers (seen live on 2026-12-20): say what to do, in Hebrew.
  if (reason === "status-502" && /credit balance/i.test(detail ?? ""))
    return "הבוט לא זמין: נגמרה היתרה בחשבון ה-API של Anthropic. מוסיפים קרדיט ב-console.anthropic.com, בעמוד Plans & Billing, והבוט חוזר לעבוד מיד. כל השאר באפליקציה עובד.";
  if (reason === "status-502" && /(authentication|invalid x-api-key|permission)/i.test(detail ?? ""))
    return "הבוט לא זמין: מפתח ה-API בשרת לא תקין. צריך לעדכן אותו בהגדרות ה-Worker ב-Cloudflare. כל השאר באפליקציה עובד.";
  if (reason === "status-502") return `שירות הבינה המלאכותית החזיר שגיאה${detail ? ` (${detail})` : ""}. כל השאר באפליקציה עובד; אפשר לנסות שוב.`;
  if (reason === "cap") return "הגעת לתקרת ההודעות להיום. אפשר להמשיך מחר, וכל השאר באפליקציה עובד.";
  if (reason === "network") return "אין חיבור לשרת כרגע. כל השאר באפליקציה עובד; אפשר לנסות שוב.";
  if (reason === "timeout") return "התשובה לקחה יותר מדי זמן. אפשר לנסות שוב, אולי בבקשה קצרה יותר.";
  // Show the server's reason, so a problem can be told apart from another (2026-12-20).
  const code = reason.startsWith("status-") ? reason.slice(7) : reason;
  return `הבוט לא זמין כרגע (שגיאה ${code}${detail ? `: ${detail}` : ""}). כל השאר באפליקציה עובד.`;
}
