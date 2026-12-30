/* global __dirname */
// Continue on another machine, from the phone: which of another desktop's
// workspaces is the chat's repository, how far a move is in words, and who is
// offered it.
const assert = require("node:assert/strict");
const path = require("node:path");
const { test } = require("node:test");

const buildRoot = path.resolve(__dirname, "../../../.mobile-test-build/mobile");
const { transferNotice, transferProgressWords, transferProject } = require(path.join(buildRoot, "src/features/conversations/chatTransfer.js"));
const { phoneChatOffers } = require(path.join(buildRoot, "src/api/chatOffers.js"));

const workspace = (workspaceId, projectKey, worktree = null) => ({ workspaceId, projectKey, worktree });

test("a chat goes to the clone of its repository there, and a folder of the same path is not one", () => {
  const here = [workspace("chat", "repo:github.com/acme/app"), workspace("plain", "/Users/dev/notes")];
  const there = [
    workspace("other", "repo:github.com/acme/site"),
    workspace("tree", "repo:github.com/acme/app", "pool-02"),
    workspace("clone", "repo:github.com/acme/app"),
    workspace("notes", "/Users/dev/notes"),
  ];
  assert.equal(transferProject(here, "chat", there), "clone");
  assert.equal(transferProject(here, "chat", there.slice(0, 2)), "tree");
  assert.equal(transferProject(here, "chat", there.slice(0, 1)), null);
  assert.equal(transferProject(here, "plain", there), null);
  assert.equal(transferProject(here, "gone", there), null);
});

test("a move says how far it is", () => {
  assert.match(transferProgressWords("mac-mini", { stage: "sending", sent: 1, total: 4 }), /mac-mini, 25% done/);
  assert.match(transferProgressWords("mac-mini", { stage: "waiting", message: "The agent is working." }), /The agent is working\.$/);
});

test("a chat kept here while the other machine could not be asked says that it may be there too", () => {
  const kept = { ok: false, stayed: true, cancelled: true, message: "" };
  assert.equal(transferNotice("Fix it", "mac-mini", kept), null);
  const notice = transferNotice("Fix it", "mac-mini", { ...kept, mayBeInBoth: true });
  assert.equal(notice.title, "“Fix it” stays here");
  assert.equal(notice.tone, "warn");
  assert.match(notice.message, /couldn’t reach mac-mini, so the chat may be going on there too/);
});

test("only the owner's own phone is offered it, and only where the desktop serves it", () => {
  const welcome = (owner, capabilities) => ({
    capabilities,
    conversation: { protocolVersion: 1, minProtocolVersion: 1, capabilities: [] },
    grant: { clientId: "phone", name: "android-phone", owner, scopes: ["conversation:read", "conversation:operate", "conversation:create"], ceiling: "bypass" },
  });
  assert.equal(phoneChatOffers(welcome(true, ["chat-transfer"])).transfer, true);
  assert.equal(phoneChatOffers(welcome(false, ["chat-transfer"])).transfer, false);
  assert.equal(phoneChatOffers(welcome(true, [])).transfer, false);
});
