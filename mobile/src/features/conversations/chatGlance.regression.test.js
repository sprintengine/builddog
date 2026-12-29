const assert = require("node:assert/strict");
const { test } = require("node:test");
const {
  artifactGlanceLine,
  chatGlanceLine,
  knownGlance,
  noteGlance,
} = require("../../../.mobile-test-build/mobile/src/features/conversations/chatGlance.js");

const NOW = 1_800_000_000_000;
const glance = { agentId: "a", title: "Fix the login", providerId: "codex-agent", state: "working" };

test("a held link says the chat's state, its tasks when it has a list, and when it last did something", () => {
  const read = (more) => chatGlanceLine({ ok: true, glance: { ...glance, ...more } }, NOW);
  assert.equal(read({ tasks: { completed: 2, total: 4 }, activityAt: NOW }), "Working · 2 of 4 tasks · active just now");
  assert.equal(read({ state: "needs_input", activityAt: NOW - 5 * 60_000 }), "Needs you · active 5m ago");
  assert.equal(read({ state: "idle" }), "Idle");
});

test("a chat that is gone reads apart from one whose machine did not answer", () => {
  assert.notEqual(chatGlanceLine({ ok: false, gone: true }), chatGlanceLine({ ok: false, gone: false }));
});

test("a held link to an artifact says its newest version, when it was saved and whose chat it is", () => {
  const artifact = { id: "checkout", title: "Checkout", format: "page", versions: [{ version: 3, at: NOW }, { version: 2, at: 1 }] };
  assert.equal(artifactGlanceLine(artifact, "Storefront", NOW), "Version 3 · saved just now · Storefront");
  assert.equal(artifactGlanceLine(artifact, null, NOW), "Version 3 · saved just now");
  assert.ok(artifactGlanceLine(undefined, "Storefront", NOW));
});

test("what a chat answered is known by its machine, its chat and its agent", () => {
  const chat = { deviceId: "d1", workspaceId: "ws", agentId: "a" };
  noteGlance(chat, glance);
  assert.equal(knownGlance(chat), glance);
  assert.equal(knownGlance({ ...chat, deviceId: "d2" }), null);
  assert.equal(knownGlance({ ...chat, agentId: null }), null);
});
