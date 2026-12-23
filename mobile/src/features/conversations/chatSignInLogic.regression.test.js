const assert = require("node:assert/strict");
const { test } = require("node:test");
const { afterSignIn, signInFailureRowId } = require("../../../.mobile-test-build/mobile/src/features/conversations/chatSignInLogic.js");

const user = (id, text, extra = {}) => ({ kind: "message", id, role: "user", text, at: 1, ...extra });
const studio = (id, text) => ({ kind: "studio", id, text, at: 1 });
const failed = (id, kind = "auth_expired", actions = ["sign_in", "retry"]) => ({
  kind: "message",
  id,
  role: "assistant",
  text: "",
  at: 2,
  failure: { kind, title: "t", sentence: "s", actions },
});

test("the latest failed turn shows the sign-in only when its agent is not signed in", () => {
  assert.equal(signInFailureRowId([user("u1", "hi"), failed("f1")]), "f1");
  assert.equal(signInFailureRowId([user("u1", "hi"), failed("f1", "rate_limited", ["retry"])]), null);
  assert.equal(signInFailureRowId([user("u1", "hi")]), null);
});

test("a failure that a later message has passed shows no sign-in and sends nothing", () => {
  const rows = [user("u1", "first"), failed("f1"), user("u2", "again")];
  assert.equal(signInFailureRowId(rows), null);
  assert.equal(afterSignIn(rows, "f1"), null);
  assert.equal(signInFailureRowId([failed("f1"), studio("s1", "Resume")]), null);
});

test("a message of words alone goes again; one that cannot be repeated exactly goes back to the composer", () => {
  assert.deepEqual(afterSignIn([user("u1", "fix it"), failed("f1")], "f1"), { send: "fix it" });
  assert.deepEqual(afterSignIn([user("u1", "look", { images: [{}] }), failed("f1")], "f1"), { putBack: "look" });
  assert.deepEqual(afterSignIn([user("u1", "read", { files: ["a.txt"] }), failed("f1")], "f1"), { putBack: "read" });
  assert.deepEqual(afterSignIn([studio("s1", "Carry on"), failed("f1")], "f1"), { putBack: "Carry on" });
});

test("a subagent's task is the desktop's to carry on with; what the person wrote to it goes again", () => {
  assert.equal(afterSignIn([studio("s1", "Review it"), failed("f1")], "f1", true), null);
  assert.deepEqual(afterSignIn([user("u1", "and this"), failed("f1")], "f1", true), { send: "and this" });
});
