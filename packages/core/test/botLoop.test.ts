import { test } from "node:test";
import assert from "node:assert/strict";
import { BOT_CUT_TEXT, runBotLoop, type BotReply } from "../src/botLoop.ts";

const replies = (list: BotReply[]) => {
  const seen: any[] = [];
  let i = 0;
  return { seen, send: async (req: Record<string, unknown>) => (seen.push(structuredClone(req)), list[i++]) };
};

test("the system prompt stays the same in every round, even after the basket changed", async () => {
  let basket = ["חלב"];
  const s = replies([
    { content: [{ type: "thinking", thinking: "…", signature: "x" }, { type: "tool_use", id: "t1", name: "add_item", input: { code: "1" } }], stop_reason: "tool_use" },
    { content: [{ type: "tool_use", id: "t2", name: "get_basket", input: {} }], stop_reason: "tool_use" },
    { content: [{ type: "text", text: "הוספתי." }], stop_reason: "end_turn" },
  ]);
  const text = await runBotLoop({
    history: [],
    userText: "תוסיף עגבניות",
    context: { basket },
    send: s.send,
    run: async (name) => {
      if (name === "add_item") basket = [...basket, "עגבניות"];
      return { result: basket };
    },
  });
  assert.equal(text, "הוספתי.");
  assert.equal(s.seen.length, 3);
  assert.ok(s.seen.every((r) => r.system === s.seen[0].system));
  // Thinking blocks go back unchanged, before the tool results.
  assert.deepEqual(s.seen[1].messages[1].content[0], { type: "thinking", thinking: "…", signature: "x" });
  assert.equal(s.seen[1].messages[2].content[0].type, "tool_result");
  assert.equal(s.seen[0].output_config.effort, "medium");
  assert.ok((s.seen[0].max_tokens as number) >= 4000);
});

test("history starts with the user; an empty cut answer says so", async () => {
  const s = replies([{ content: [{ type: "thinking", thinking: "…", signature: "x" }], stop_reason: "max_tokens" }]);
  const text = await runBotLoop({
    history: [
      { role: "assistant", content: "שלום" },
      { role: "user", content: "מה בסל?" },
      { role: "assistant", content: "חלב" },
    ],
    userText: "ועוד?",
    context: {},
    send: s.send,
    run: async () => ({ result: null }),
  });
  assert.equal(text, BOT_CUT_TEXT);
  assert.equal(s.seen[0].messages[0].role, "user");
  assert.equal(s.seen[0].messages.length, 3);
});

test("a tool that throws becomes an error result, not a crash", async () => {
  const s = replies([
    { content: [{ type: "tool_use", id: "t1", name: "x", input: {} }], stop_reason: "tool_use" },
    { content: [{ type: "text", text: "לא הצלחתי." }], stop_reason: "end_turn" },
  ]);
  const text = await runBotLoop({ history: [], userText: "?", context: {}, send: s.send, run: async () => { throw new Error("boom"); } });
  assert.equal(text, "לא הצלחתי.");
  assert.equal(s.seen[1].messages[2].content[0].is_error, true);
});
