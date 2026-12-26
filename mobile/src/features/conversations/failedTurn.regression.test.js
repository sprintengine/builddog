/* global __dirname */
const assert = require("node:assert/strict");
const path = require("node:path");
const { test } = require("node:test");

const here = path.resolve(__dirname, "../../../.mobile-test-build/mobile/src/features/conversations");
const { failedMessageAgain, failureWords, latestFailedRow, ownMessageWaits } = require(path.join(here, "failedTurn.js"));

const user = (id, text, extra = {}) => ({ kind: "message", id, role: "user", text, at: 1, ...extra });
const failed = (id, actions = ["retry"]) => ({
  kind: "message", id, role: "assistant", text: "", at: 2,
  failure: { kind: "overloaded", title: "t", sentence: "s", actions },
});

test("any failed turn that is the chat's latest can go again, with what it carried back in the box", () => {
  assert.equal(latestFailedRow([user("u1", "fix it"), failed("f1")]).id, "f1");
  assert.deepEqual(failedMessageAgain([user("u1", "fix it"), failed("f1")], "f1"), { send: "fix it" });
  assert.deepEqual(failedMessageAgain([user("u1", "look", { images: [{}] }), failed("f1")], "f1"), { putBack: "look" });
});

test("a failure that a later message has passed offers no second try", () => {
  const rows = [user("u1", "first"), failed("f1"), user("u2", "again")];
  assert.equal(latestFailedRow(rows), null);
  assert.equal(failedMessageAgain(rows, "f1"), null);
});

test("a reason nothing recognised is said on the card, unless it reads as code", () => {
  const unknown = { kind: "unknown", sentence: "Something went wrong while responding." };
  assert.deepEqual(failureWords({ ...unknown, detail: "The session ended before a reply" }), {
    sentence: "The session ended before a reply.",
  });
  assert.deepEqual(failureWords({ ...unknown, detail: '{"error":"bad thing here"}' }), {
    sentence: unknown.sentence,
    detail: '{"error":"bad thing here"}',
  });
  assert.deepEqual(failureWords({ kind: "overloaded", sentence: "It is busy.", detail: "API error 529 overloaded" }), {
    sentence: "It is busy.",
    detail: "API error 529 overloaded",
  });
});

test("a message on its way answers the failed turn, and a refused one does not", () => {
  assert.equal(ownMessageWaits([]), false);
  assert.equal(ownMessageWaits([{ failed: "Turned away." }]), false);
  assert.equal(ownMessageWaits([{ failed: "Turned away." }, {}]), true);
});
