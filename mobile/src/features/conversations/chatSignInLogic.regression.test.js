const assert = require("node:assert/strict");
const { test } = require("node:test");
const { lastSentWords, signInFailureRowId } = require("../../../.mobile-test-build/mobile/src/features/conversations/chatSignInLogic.js");

const user = (id, text) => ({ kind: "message", id, role: "user", text, at: 1 });
const failed = (id, kind, actions) => ({
  kind: "message",
  id,
  role: "assistant",
  text: "",
  at: 2,
  failure: { kind, title: "t", sentence: "s", actions },
});

test("the latest failed turn shows the sign-in only when its agent is not signed in", () => {
  assert.equal(signInFailureRowId([user("u1", "hi"), failed("f1", "auth_expired", ["sign_in", "retry"])]), "f1");
  assert.equal(signInFailureRowId([user("u1", "hi"), failed("f1", "rate_limited", ["retry"])]), null);
  assert.equal(signInFailureRowId([user("u1", "hi")]), null);
});

test("a failure that a later message has passed shows no sign-in", () => {
  assert.equal(signInFailureRowId([failed("f1", "auth_expired", ["sign_in"]), user("u2", "again")]), null);
});

test("the words of the last message go again after a sign-in", () => {
  assert.equal(lastSentWords([user("u1", "first"), failed("f1", "auth_expired", []), user("u2", "second")]), "second");
  assert.equal(lastSentWords([failed("f1", "auth_expired", [])]), null);
  assert.equal(lastSentWords([user("u1", "  ")]), null);
});
