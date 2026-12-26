/* global __dirname */
const assert = require("node:assert/strict");
const path = require("node:path");
const { test } = require("node:test");

// What a chat does with a person's own words: the web addresses in them, the
// box after a send, and an answer half written when they leave the chat.

const built = (file) => require(path.resolve(__dirname, "../../../.mobile-test-build/mobile/src/features/conversations", file));
const { webLinkParts, withoutSentWords } = built("webLinks.js");
const { closeRequestDrafts, keepRequestDraft, requestDraft, requestDraftSent } = built("requestDrafts.js");

test("a web address in a sent message is a link, without the sentence's own punctuation", () => {
  assert.deepEqual(webLinkParts("See https://example.com/a?b=1. Then (https://example.com/c_(d)) and README.md"), [
    { text: "See " },
    { text: "https://example.com/a?b=1", href: "https://example.com/a?b=1" },
    { text: ". Then (" },
    { text: "https://example.com/c_(d)", href: "https://example.com/c_(d)" },
    { text: ") and README.md" },
  ]);
  assert.deepEqual(webLinkParts("nothing here, not https:// either"), [{ text: "nothing here, not https:// either" }]);
  assert.deepEqual(webLinkParts(""), [{ text: "" }]);
});

test("a saved message leaves the box, and what was typed while it was saved stays", () => {
  assert.equal(withoutSentWords("run the tests", "run the tests"), "");
  assert.equal(withoutSentWords("run the tests\nand the lint", "run the tests"), "and the lint");
  assert.equal(withoutSentWords("run all the tests", "run the tests"), "run all the tests");
});

const draft = (typed) => ({ picks: {}, freeText: { "Which one?": typed }, part: 0 });
test("a half-typed answer is there when the chat is opened again, for that request alone", () => {
  keepRequestDraft("chat", "r1", draft("the first"));
  assert.equal(requestDraft("chat", "r1").freeText["Which one?"], "the first");
  assert.equal(requestDraft("chat", "r2"), undefined);
  assert.equal(requestDraft("other", "r1"), undefined);
  assert.deepEqual(closeRequestDrafts("chat", new Set(["r1"])), [], "still open");
  assert.deepEqual(closeRequestDrafts("chat", new Set()), ["the first"], "closed without it: the words come back once");
  assert.deepEqual(closeRequestDrafts("chat", new Set()), []);
});
test("an answer that went to the desktop is not given back, unless it was changed after a refusal", () => {
  keepRequestDraft("chat", "r1", draft("sent"));
  requestDraftSent("chat", "r1");
  keepRequestDraft("chat", "r1", draft("sent")); // the chat left and opened again meanwhile
  keepRequestDraft("chat", "r2", draft("sent"));
  requestDraftSent("chat", "r2");
  keepRequestDraft("chat", "r2", draft("changed"));
  assert.deepEqual(closeRequestDrafts("chat", new Set()), ["changed"]);
});
test("an answer cleared by hand is forgotten", () => {
  keepRequestDraft("chat", "r1", draft("a"));
  keepRequestDraft("chat", "r1", draft("  "));
  assert.equal(requestDraft("chat", "r1"), undefined);
});
