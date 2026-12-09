/* global __dirname */
const assert = require("node:assert/strict");
const path = require("node:path");
const test = require("node:test");

const buildRoot = path.resolve(__dirname, "../../../.mobile-test-build/mobile");
const {
  phoneChatActions,
  phoneMenuActions,
  phoneActionMessages,
  forkAgentId,
  messageRowText,
  messageCarriesUploads,
  messageTimeLabel,
  messagePressAction,
  actionsPageRows,
} = require(
  path.join(buildRoot, "src/features/conversations/chatActionsLogic.js"),
);

// The "+" sheet's This chat on the phone, per runtime: the same rule as the
// desktop's "+" menu (the timeline package's), less what the phone cannot
// carry (a side question, a terminal), and only what the desktop serves.

const ALL = { operate: true, handoff: true, rewind: true, fork: true };
const CLAUDE = { handoff: true, fork: true, rewind: true, sideQuestion: true };
const CODEX = { fork: true };

test("a Claude Code chat has every action the phone can carry", () => {
  assert.deepEqual(phoneChatActions({ cli: "claude-code", capabilities: CLAUDE, offers: ALL, hasReply: true }), [
    "compact",
    "handoff",
    "fork",
    "rewind",
  ]);
});

test("a Codex chat compacts and forks", () => {
  assert.deepEqual(phoneChatActions({ cli: "codex", capabilities: CODEX, offers: ALL, hasReply: true }), [
    "compact",
    "fork",
  ]);
});

test("an ACP agent's chat forks only", () => {
  assert.deepEqual(phoneChatActions({ cli: "opencode", capabilities: CODEX, offers: ALL, hasReply: true }), ["fork"]);
});

test("a desktop that does not serve an action, a pairing that only follows, or a chat with no reply offers less", () => {
  assert.deepEqual(
    phoneChatActions({
      cli: "claude-code",
      capabilities: CLAUDE,
      offers: { operate: true, handoff: false, rewind: false, fork: true },
      hasReply: true,
    }),
    ["compact", "fork"],
  );
  assert.deepEqual(
    phoneChatActions({ cli: "claude-code", capabilities: CLAUDE, offers: { ...ALL, operate: false }, hasReply: true }),
    [],
  );
  assert.deepEqual(phoneChatActions({ cli: "claude-code", capabilities: CLAUDE, offers: ALL, hasReply: false }), []);
  assert.deepEqual(
    phoneChatActions({ cli: "claude-code", capabilities: CLAUDE, offers: ALL, hasReply: true, subagent: true }),
    [],
  );
});

test("the first page carries the four in order", () => {
  assert.deepEqual(phoneMenuActions(["fork", "compact"]), ["compact", "fork"]);
});

test("the pages list the person's messages, newest first, not the app's own", () => {
  const entries = [
    { kind: "user", id: "a", seq: 1, text: "First\nmore" },
    { kind: "assistant", turnId: "t", text: "", reasoning: "", status: "complete" },
    { kind: "user", id: "n", seq: 2, text: "notice", origin: { kind: "studio", reason: "agent-notice" } },
    { kind: "user", id: "b", seq: 3, text: "Second" },
  ];
  assert.deepEqual(
    phoneActionMessages(entries).map((message) => message.id),
    ["b", "a"],
  );
});

test("a message's row is its words on one line, for the row to clamp to two", () => {
  assert.equal(messageRowText("First\n\nmore  words\t"), "First more words");
  assert.equal(messageRowText("   "), "…");
});

test("a message's time is worded as the desktop's pages word it", () => {
  const now = new Date(2026, 11, 4, 15, 0).getTime();
  const clock = (at) => new Date(at).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  const today = new Date(2026, 11, 4, 14, 20).getTime();
  const yesterday = new Date(2026, 11, 3, 9, 5).getTime();
  const thisWeek = new Date(2026, 11, 1, 9, 5).getTime();
  const lastYear = new Date(2025, 5, 2, 9, 5).getTime();
  assert.equal(messageTimeLabel(today, now, "Yesterday"), clock(today));
  assert.equal(messageTimeLabel(yesterday, now, "Yesterday"), `Yesterday ${clock(yesterday)}`);
  assert.match(messageTimeLabel(thisWeek, now, "Yesterday"), new RegExp(`^\\S+ ${clock(thisWeek)}$`));
  assert.match(messageTimeLabel(lastYear, now, "Yesterday"), /2025/);
  assert.equal(messageTimeLabel(undefined, now, "Yesterday"), "");
});

test("a fork is named as every client names one", () => {
  assert.equal(forkAgentId("claude-agent", "abc"), "conversation-claude-agent-abc");
});

test("a message with pictures or files is told apart, so the phone leaves its rewind and fork to the desktop", () => {
  const [withPicture, withFile, plain] = phoneActionMessages([
    { kind: "user", id: "p", seq: 1, text: "", storedAttachments: [{ id: "i", ref: "r", mediaType: "image/png", byteLength: 4 }] },
    { kind: "user", id: "f", seq: 2, text: "see", files: [{ path: "/Users/dev/spec.pdf" }] },
    { kind: "user", id: "t", seq: 3, text: "words" },
  ]).reverse();
  assert.equal(messageCarriesUploads(withPicture), true);
  assert.equal(messageCarriesUploads(withFile), true);
  assert.equal(messageCarriesUploads(plain), false);
  // Tapped, it explains rather than forking or rewinding without its pictures.
  for (const page of ["fork", "rewind"]) {
    assert.equal(messagePressAction(withPicture, page), "explain");
    assert.equal(messagePressAction(withFile, page), "explain");
    assert.equal(messagePressAction(plain, page), page);
  }
});

test("the Actions page narrows its actions and the agent's commands by one search", () => {
  const names = { compact: "Compact", handoff: "Hand off", fork: "Fork from…", rewind: "Rewind to…" };
  const commands = [
    { name: "usage", description: "Show plan usage" },
    { name: "deploy", description: "Ship the site" },
  ];
  const rows = (query) => {
    const found = actionsPageRows(["compact", "fork"], commands, query, names);
    return [found.actions, found.commands.map((command) => command.name)];
  };
  assert.deepEqual(rows(""), [["compact", "fork"], ["usage", "deploy"]]);
  assert.deepEqual(rows("/usa"), [[], ["usage"]]);
  assert.deepEqual(rows("site"), [[], ["deploy"]]);
  assert.deepEqual(rows("fork"), [["fork"], []]);
});
