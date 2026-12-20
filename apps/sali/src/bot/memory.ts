// What Sali learns about the user and the chat itself: only on the phone (rule 2, BOT-10).
import { emptyMemory, readJson, writeJson, type BotMemory } from "@sali/core";
import { kv } from "@/storage/kv";

const MEMORY_KEY = "bot.memory.v1";
const CHAT_KEY = "bot.chat.v1";
const CHAT_DAYS = 30;

export async function loadMemory(): Promise<BotMemory> {
  return { ...emptyMemory(), ...(await readJson<BotMemory>(kv, MEMORY_KEY, emptyMemory())) };
}
export async function saveMemory(m: BotMemory): Promise<void> {
  await writeJson(kv, MEMORY_KEY, m);
}

/** Remember a substitute the user approved, to use it again in the next fill of that chain. */
export async function rememberSubstitute(chainId: string, originalCode: string, sub: { productCode: string; name: string }) {
  const m = await loadMemory();
  m.approvedSubs[chainId] = { ...(m.approvedSubs[chainId] ?? {}), [originalCode]: sub };
  await saveMemory(m);
}
export async function forgetSubstitute(chainId: string, originalCode: string) {
  const m = await loadMemory();
  if (m.approvedSubs[chainId]) delete m.approvedSubs[chainId][originalCode];
  await saveMemory(m);
}

export interface ChatCard {
  kind: "done" | "confirm" | "link" | "question";
  text: string;
  /** done: undo is possible while the chat is open. confirm: an action to run on "אישור". */
  action?: { type: "fill" | "save-cart"; chainId: string } | { type: "screen"; screen: string };
  options?: string[];
  undoId?: string;
  undone?: boolean;
  confirmed?: boolean;
}
export interface ChatMessage {
  role: "user" | "assistant";
  text: string;
  cards?: ChatCard[];
  at: number;
  /** An error answer ("not available"…): shown, but never sent back to the model. */
  error?: boolean;
}

export async function loadChat(): Promise<ChatMessage[]> {
  const all = await readJson<ChatMessage[]>(kv, CHAT_KEY, []);
  const since = Date.now() - CHAT_DAYS * 86400_000;
  return all.filter((m) => m.at >= since);
}
export async function saveChat(chat: ChatMessage[]): Promise<void> {
  await writeJson(kv, CHAT_KEY, chat.slice(-200));
}
export async function clearChat(): Promise<void> {
  await kv.set(CHAT_KEY, "[]");
}
