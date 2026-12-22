const assert = require("node:assert/strict");
const { test } = require("node:test");
const { sideQuestionOf } = require("../../../.mobile-test-build/mobile/src/features/conversations/sideQuestion.js");

const chat = { answers: true, uploads: 0 };

test("/btw is a side question where the chat's agent answers them, and is never a message", () => {
  assert.deepEqual(sideQuestionOf("/btw which file was that?", chat), { question: "which file was that?" });
  assert.deepEqual(sideQuestionOf(" /BTW\nwhy? ", chat), { question: "why?" });
  assert.match(sideQuestionOf("/btw", chat).refusal, /Type your question/);
  assert.match(sideQuestionOf("/btw what is this?", { ...chat, uploads: 1 }).refusal, /only have text/);
  for (const answers of [false, undefined])
    assert.match(sideQuestionOf("/btw which file?", { ...chat, answers }).refusal, /can’t answer side questions/);
});

test("any other message is left to be sent", () => {
  for (const text of ["btw, fix the tests", "/btwx", "/compact", "see /btw", ""]) assert.equal(sideQuestionOf(text, chat), null, text);
});
