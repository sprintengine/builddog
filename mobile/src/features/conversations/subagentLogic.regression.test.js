const assert = require("node:assert/strict");
const { test } = require("node:test");
const { isSubagentStart } = require("../../../.mobile-test-build/packages/conversation-timeline/src/public.js");
const {
  chatSubagentName,
  chatSubagentStatus,
  directLanes,
  agentWork,
  parentRelation,
  stepsBackTo,
  subagentCounts,
  subagentEntries,
  subagentStartFacts,
  subagentThread,
  subagentsFooter,
  subagentSignInPlaces,
} = require("../../../.mobile-test-build/mobile/src/features/conversations/subagentLogic.js");

const subagent = (over = {}) => ({
  workspaceId: "ws", agentId: "child", title: "Review the diff", providerId: "cursor-agent", modelId: "default",
  readOnly: false, status: "working", task: "Review the diff", startedAt: 1_000, ...over,
});
const lane = (over = {}) => ({ id: "lane", turn: "t", task: "Find the call sites", status: "running", startedAt: 2_000, messages: [], steps: [], ...over });

test("a subagent chat says how it stands in the desktop's words", () => {
  assert.deepEqual(chatSubagentStatus(subagent({ status: "needs_input" }), 9_000), { text: "Needs you", tone: "waiting" });
  assert.deepEqual(chatSubagentStatus(subagent(), 43_000), { text: "Working · 42s", tone: "working" });
  assert.deepEqual(chatSubagentStatus(subagent({ status: "working", endedAt: 5_000 }), 43_000), { text: "Working", tone: "working" });
  assert.deepEqual(chatSubagentStatus(subagent({ status: "completed", endedAt: 65_000 }), 0), { text: "Done in 1m 4s", tone: "quiet" });
  assert.deepEqual(chatSubagentStatus(subagent({ status: "failed", endedAt: 10_000 }), 0), { text: "Failed after 9s", tone: "failed" });
  assert.deepEqual(chatSubagentStatus(subagent({ status: "stopped" }), 0), { text: "Stopped", tone: "quiet" });
  assert.equal(chatSubagentName(subagent({ title: " ", task: "" })), "Subagent");
});

test("a subagent that a usage limit stopped says until when it waits for the limit", () => {
  const status = chatSubagentStatus(subagent({ status: "failed", endedAt: 10_000, resumeAt: 3_600_000 }), 0);
  assert.equal(status.tone, "waiting");
  assert.match(status.text, /^Waits for the usage limit until /);
});

test("a resumed subagent is one row that says its round, timed from that round", () => {
  const resumed = (over) => subagent({ round: 2, roundStartedAt: 100_000, ...over });
  assert.deepEqual(chatSubagentStatus(resumed({ status: "starting" }), 112_000), { text: "Round 2 · Working · 12s", tone: "working" });
  assert.deepEqual(chatSubagentStatus(resumed({ status: "completed", endedAt: 140_000 }), 0), { text: "Round 2 · Done in 40s", tone: "quiet" });
  assert.deepEqual(chatSubagentStatus(resumed({ status: "needs_input" }), 0), { text: "Round 2 · Needs you", tone: "waiting" });
});

test("a subagent opens as a chat of its own, on its parent's machine", () => {
  const parent = { workspaceId: "ws", agentId: "parent", title: "Main", phase: "idle", updatedAt: 0, createdAt: 0, providerId: "claude-agent", modelId: "default", turnCount: 3, lastSeq: 40, host: { id: "ssh:build-box", kind: "ssh", label: "build-box", color: "teal" } };
  const thread = subagentThread(subagent({ status: "needs_input", sessionId: "s1", permissionPreset: "manual" }), parent);
  assert.equal(thread.agentId, "child");
  assert.equal(thread.phase, "waiting_for_input");
  assert.equal(thread.lastSeq, 0, "its own log, read from the start");
  assert.equal(thread.sessionId, "s1");
  assert.equal(thread.host.label, "build-box");
  assert.equal(parentRelation({ kind: "chat", agentId: "parent", name: "Main", main: true }), "Main chat");
  assert.equal(parentRelation({ kind: "lane", laneId: "x", name: "Explore" }), "Parent agent");
});

test("only a chat's own subagents are listed, never a grandchild", () => {
  const lanes = [lane({ id: "a" }), lane({ id: "b", parentId: "a" }), lane({ id: "c", parentId: "b" })];
  assert.deepEqual(directLanes(lanes).map((entry) => entry.id), ["a"]);
  assert.deepEqual(directLanes(lanes, "a").map((entry) => entry.id), ["b"]);
  assert.deepEqual(directLanes(lanes, "b").map((entry) => entry.id), ["c"]);
  assert.deepEqual(subagentCounts(lanes, [subagent(), subagent({ agentId: "d", status: "completed" })]), { total: 3, working: 2 });
});

test("the list puts what works first, oldest first, and what finished newest first", () => {
  const { working, finished } = subagentEntries({
    lanes: [lane({ id: "l1", startedAt: 3_000 }), lane({ id: "l2", status: "done", outcome: "ok", startedAt: 500 })],
    subagents: [subagent({ startedAt: 4_000 }), subagent({ agentId: "old", status: "completed", startedAt: 1_000, endedAt: 2_000 })],
  });
  assert.deepEqual(working.map((entry) => entry.key), ["lane:l1", "chat:child"]);
  assert.deepEqual(finished.map((entry) => entry.key), ["chat:old", "lane:l2"]);
  assert.equal(subagentsFooter(2, 0), "2 working");
  assert.equal(subagentsFooter(1, 3), "1 working · 3 finished");
});

test("subagent.start reads as who it started, and finds the chat it made", () => {
  assert.equal(isSubagentStart({ name: "mcp__builddog__subagent_start", serverName: "builddog" }), true);
  assert.equal(isSubagentStart({ name: "subagent.start" }), true);
  assert.equal(isSubagentStart({ name: "mcp__other__subagent_start", serverName: "other" }), false);
  const facts = subagentStartFacts(
    { input: { cli: "cursor", cliModel: "muse-wonder-1.0[1m]", readOnly: true }, output: JSON.stringify({ subagentId: "child", result: "ok" }) },
    "claude-code",
  );
  assert.deepEqual(facts, { subagentId: "child", cli: "cursor", words: "Started a subagent · Cursor · muse-wonder-1.0 · Read-only" });
  const cut = subagentStartFacts({ input: {}, output: '{"subagentId": "child2", "result": "a long reply cut sho' }, "codex");
  assert.equal(cut.subagentId, "child2", "a cut answer still names its chat");
  assert.equal(cut.cli, "codex", "no CLI named: the chat's own");
  assert.equal(cut.words, "Started a subagent");
  // A project's own agent starts threads, which go by their names.
  assert.equal(subagentStartFacts({ input: { name: "Fix tax", cli: "cursor" } }, null, true).words, "Started thread Fix tax");
});

test("a parent's link goes back to its screen under the top when it is there", () => {
  const routes = ["Home", "Conversation:parent", "ConversationAgents", "Conversation:child", "ConversationAgents"];
  assert.equal(stepsBackTo(routes, (route) => route === "Conversation:parent"), 3);
  assert.equal(stepsBackTo(routes, (route) => route === "ConversationAgents"), 2, "the nearest under the top");
  assert.equal(stepsBackTo(routes, (route) => route === "ConversationAgents" && false), null);
  assert.equal(stepsBackTo(["Conversation:parent"], () => true), null, "the top itself is not under the top");
});

test("an agent's own thread folds its steps between its words, as a chat does", () => {
  const step = (id, startedAt, over = {}) => ({ id, name: "Read", status: "ok", startedAt, ...over });
  const lane = {
    status: "running",
    steps: [step("a", 1), step("b", 2, { status: "error" }), step("c", 5), step("card", 6), step("d", 7)],
    messages: [{ at: 3, text: "Found it." }, { at: 9, text: "Writing it up." }],
  };
  const { blocks, afterSteps } = agentWork(lane, [], (tool) => tool.id === "card");
  assert.deepEqual(
    blocks.map((block) => (block.kind === "words" ? block.text : block.kind === "run" ? block.steps.map((tool) => tool.id).join("+") : `${block.kind} ${block.step.id}`)),
    ["a+b", "Found it.", "c", "apart card", "d"],
  );
  assert.deepEqual(afterSteps, ["Writing it up."]);
  // The run it is in now, unless it only waits for an agent of its own.
  const at = (children) => agentWork({ ...lane, messages: lane.messages.slice(0, 1) }, children, (tool) => tool.id === "card").liveRun;
  assert.equal(at([]), "run:d");
  assert.equal(at([{ status: "running" }]), null);
  assert.equal(at([{ status: "running", agent: { background: true } }]), "run:d");
  assert.equal(at([{ status: "done" }]), "run:d");
});

test("a subagent the turn started stays in view, where it came, out of the runs of steps around it", () => {
  const { projectPhoneConversation } = require("../../../.mobile-test-build/mobile/src/features/conversations/conversationLogic.js");
  const event = (seq, type, payload) => ({ id: `e${seq}`, seq, sessionId: "s", workspaceId: "w", agentId: "a", createdAt: seq, type, payload });
  const { rows } = projectPhoneConversation([
    event(1, "turn_started", { turnId: "t" }),
    event(2, "tool_started", { turnId: "t", toolUseId: "r", name: "Read", input: { path: "a.ts" } }),
    event(3, "tool_output", { turnId: "t", toolUseId: "r", status: "ok" }),
    event(4, "tool_started", { turnId: "t", toolUseId: "s", name: "mcp__builddog__subagent_start", serverName: "builddog", input: {} }),
    event(5, "tool_output", { turnId: "t", toolUseId: "s", status: "ok" }),
    event(6, "tool_started", { turnId: "t", toolUseId: "g", name: "Grep", input: { pattern: "x" } }),
    event(7, "tool_output", { turnId: "t", toolUseId: "g", status: "ok" }),
    event(8, "content_delta", { turnId: "t", text: "Done." }),
  ]);
  const runs = rows.filter((row) => row.kind === "tools");
  assert.deepEqual(runs.map((row) => row.tools.map((tool) => tool.id)), [["r"], ["s"], ["g"]]);
});

test("a subagent whose CLI is not signed in says so, and one sign-in serves all that wait for that CLI", () => {
  const failure = { kind: "auth_expired", retryable: false };
  const out = (over) => subagent({ status: "failed", endedAt: 10_000, failure, ...over });
  assert.deepEqual(chatSubagentStatus(out(), 0), { text: "Not signed in", tone: "waiting" });
  const all = [out({ agentId: "a" }), out({ agentId: "b" }), out({ agentId: "c", providerId: "grok-agent" }), out({ agentId: "d", failure: undefined })];
  const start = (id) => ({
    kind: "tools",
    id: `tools:${id}`,
    tools: [{ id: `call-${id}`, name: "mcp__builddog__subagent_start", output: JSON.stringify({ subagentId: id }) }],
  });
  const news = (id, ...agentIds) => ({
    kind: "studio",
    id,
    notices: agentIds.map((agentId) => ({ kind: "failed", subagent: true, name: "Codex", agentId })),
  });
  const places = (...rows) => [...subagentSignInPlaces(rows, all)].map(([place, entry]) => [place, entry.agentId]);
  const starts = ["a", "b", "c", "d", "gone"].map(start);
  assert.deepEqual(places(...starts), [["call-c", "c"], ["call-b", "b"]]);
  // The row that says one failed takes the button from the start's row, and the newest such row has it.
  assert.deepEqual(places(...starts, news("n1", "a", "d")), [["n1:0", "a"], ["call-c", "c"]]);
  assert.deepEqual(places(...starts, news("n1", "a"), news("n2", "d", "b")), [["n2:1", "b"], ["call-c", "c"]]);
  assert.deepEqual(places(start("d"), news("n1", "d")), []);
});
