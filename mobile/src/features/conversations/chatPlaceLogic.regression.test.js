const assert = require("node:assert/strict");
const { test } = require("node:test");
const build = "../../../.mobile-test-build/mobile/src/features/conversations";
const { locateChatPlace, nextPlaceStep, rowLight } = require(`${build}/chatPlaceLogic.js`);
const { askOfChat, takeChatRequest, CHAT_REQUEST_MAX_AGE_MS } = require(`${build}/chatRequests.js`);
const { deriveConversationRows } = require("../../../.mobile-test-build/packages/conversation-timeline/src/conversationRows.js");

const tool = (id) => ({ id, name: "Read", kind: "read", input: {}, summary: "", status: "ok" });
const lane = (id, steps, more = {}) => ({ id, turn: "t2", task: id, status: "done", startedAt: 1, messages: [], steps, ...more });
const inner = lane("lane-2", [tool("inner-2")], { parentId: "lane-1" });
const outer = lane("lane-1", [tool("inner-1"), tool("lane-2")]);
const board = lane("lane-3", [tool("inner-3")], { parentId: "workflow" });
const lanes = [outer, inner, board];
const recent = [
  { kind: "message", id: "m2", role: "user", text: "Go", at: 1 },
  { kind: "tools", id: "tools:a", tools: [tool("a"), tool("b")], turn: "t2" },
  { kind: "agent", id: "agent:lane-1", lane: outer },
  { kind: "message", id: "t2:reply", role: "assistant", text: "Done", at: 2, turn: "t2" },
];
const find = (item, whole = true, rows = recent) => locateChatPlace({ rows, lanes }, item, whole);

test("each kind of id has its place: a step, a message, a turn, a sub-agent and what is on its page", () => {
  assert.deepEqual(find("b"), { at: "row", index: 1, lit: "b" });
  assert.deepEqual(find("m2"), { at: "row", index: 0, lit: rowLight("m2") });
  assert.deepEqual(find("t2"), { at: "row", index: 1, lit: rowLight("tools:a") });
  assert.deepEqual(find("lane-1"), { at: "row", index: 2, lit: rowLight("agent:lane-1") });
  assert.deepEqual(find("inner-1"), { at: "agent", laneId: "lane-1", item: "inner-1" });
  // An agent that an agent started is on the page of the one that started it.
  assert.deepEqual(find("lane-2"), { at: "agent", laneId: "lane-1", item: "lane-2" });
  assert.deepEqual(find("inner-2"), { at: "agent", laneId: "lane-2", item: "inner-2" });
  // A workflow's agent has no card in the chat.
  assert.deepEqual(find("lane-3"), { at: "agent", laneId: "lane-3" });
  assert.equal(find("nothing"), null);
  // A turn that failed or was stopped goes to its first row, which is the one that says so when it did nothing else.
  for (const status of ["failed", "interrupted"]) {
    const ended = (text) => {
      const entry = { kind: "assistant", turnId: "t9", text, reasoning: "", status, startedAt: 1, completedAt: 2 };
      return deriveConversationRows({ entries: [entry] }).rows;
    };
    assert.deepEqual(find("t9", true, ended("")), { at: "row", index: 0, lit: rowLight("failed:t9") }, status);
    assert.equal(ended("Half").at(-1).id, "failed:t9");
    assert.deepEqual(find("t9", true, ended("Half")), { at: "row", index: 0, lit: rowLight("t9:reply") }, status);
  }
});

test("an agent from an earlier page is not taken at its stand-in while that page can still be read", () => {
  const standIn = [{ kind: "agent", id: "agent:lane-1", lane: { ...outer, turn: "earlier-lane:lane-1" } }];
  assert.equal(find("lane-1", false, standIn), null);
  assert.equal(find("lane-1", true, standIn).at, "row");
});

test("a place that is not loaded reads earlier pages, and is missing only once there are none", () => {
  const chat = (page, more = {}) => ({ rows: recent, lanes, live: true, page, ...more });
  const page = { hasMore: true, beforeCursor: 40 };
  const end = { hasMore: false, beforeCursor: null };
  assert.equal(nextPlaceStep(chat(page), "old", { loading: false }).do, "load");
  assert.equal(nextPlaceStep(chat(page), "old", { loading: true, from: 40 }).do, "wait");
  // The page did not come: the chat has said why, and nothing asks for it for ever.
  assert.equal(nextPlaceStep(chat(page), "old", { loading: false, from: 40 }).do, "stop");
  assert.equal(nextPlaceStep(chat({ hasMore: true, beforeCursor: 20 }), "old", { loading: false, from: 40 }).do, "load");
  assert.equal(nextPlaceStep(chat(end), "old", { loading: false, from: 20 }).do, "missing");
  assert.equal(nextPlaceStep(chat(end, { live: false }), "old", { loading: false }).do, "wait");
  const rows = [{ kind: "tools", id: "tools:old", tools: [tool("old")], turn: "t1" }, ...recent];
  assert.deepEqual(nextPlaceStep(chat(end, { rows }), "old", { loading: false, from: 20 }), {
    do: "go",
    place: { at: "row", index: 0, lit: "old" },
  });
});

test("a request waits for its own chat, is handed over once, and is forgotten after a minute", () => {
  const chat = { deviceId: "d", workspaceId: "w", agentId: "a" };
  askOfChat(chat, { kind: "item", item: "b" }, 0);
  assert.equal(takeChatRequest({ ...chat, agentId: "other" }, 1), null);
  assert.deepEqual(takeChatRequest(chat, 1), { kind: "item", item: "b" });
  assert.equal(takeChatRequest(chat, 2), null);
  const comment = { kind: "comment", citation: { turnId: "t", quote: "Pay now" } };
  askOfChat(chat, comment, 0);
  assert.equal(takeChatRequest(chat, 1), comment);
  askOfChat(chat, { kind: "quote", text: "Words" }, 0);
  assert.equal(takeChatRequest(chat, CHAT_REQUEST_MAX_AGE_MS + 1), null);
});
