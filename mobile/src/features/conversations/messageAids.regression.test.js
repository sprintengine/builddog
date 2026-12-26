/* global __dirname */
const assert = require("node:assert/strict");
const path = require("node:path");
const { test } = require("node:test");

// What a chat does with a person's own words: the web addresses in them, the
// box after a send, an answer half written when they leave the chat, and a
// picture looked at closer.

const built = (file) => require(path.resolve(__dirname, "../../../.mobile-test-build/mobile/src/features/conversations", file));
const { webLinkParts, withoutSentWords } = built("webLinks.js");
const { MAX_ZOOM, TAP_ZOOM, WHOLE, doubleTapped, drawnSize, fingers, moved } = built("pictureZoom.js");
const { closeRequestDrafts, keepRequestDraft, requestDraft, requestDraftRefused, requestDraftSent } = built("requestDrafts.js");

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
test("an answer the desktop refused is given back when its question closes elsewhere", () => {
  keepRequestDraft("chat", "r1", draft("mine"));
  requestDraftSent("chat", "r1");
  requestDraftRefused("chat", "r1");
  assert.deepEqual(closeRequestDrafts("chat", new Set()), ["mine"]);
});
test("an answer cleared by hand is forgotten", () => {
  keepRequestDraft("chat", "r1", draft("a"));
  keepRequestDraft("chat", "r1", draft("  "));
  assert.equal(requestDraft("chat", "r1"), undefined);
});

const frame = { width: 400, height: 800 };
const wide = drawnSize({ width: 1600, height: 800 }, frame);
test("a pinch keeps what is under the fingers under them, and stops at whole and at five times", () => {
  assert.deepEqual(wide, { width: 400, height: 200 });
  assert.deepEqual(moved(WHOLE, { x: 100, y: 0 }, { x: 100, y: 0 }, 2, wide, frame), { scale: 2, x: -100, y: 0 });
  assert.equal(moved(WHOLE, { x: 0, y: 0 }, { x: 0, y: 0 }, 99, wide, frame).scale, MAX_ZOOM);
  assert.deepEqual(moved({ scale: 2, x: 50, y: 0 }, { x: 0, y: 0 }, { x: 0, y: 0 }, 0.1, wide, frame), WHOLE);
});
test("a picture cannot be dragged away from its frame, nor at all while it is whole", () => {
  assert.deepEqual(moved(WHOLE, { x: 0, y: 0 }, { x: 90, y: 90 }, 1, wide, frame), WHOLE);
  assert.deepEqual(moved({ scale: 2, x: 0, y: 0 }, { x: 0, y: 0 }, { x: 900, y: 50 }, 1, wide, frame), { scale: 2, x: 200, y: 0 });
});
test("a double tap goes closer to where it was made, and the next one back", () => {
  const near = doubleTapped(WHOLE, { x: 80, y: 0 }, wide, frame);
  assert.deepEqual(near, { scale: TAP_ZOOM, x: -120, y: 0 });
  assert.deepEqual(doubleTapped(near, { x: 0, y: 0 }, wide, frame), WHOLE);
});
test("the fingers' middle and spread", () => {
  assert.deepEqual(fingers([{ x: 0, y: 0 }, { x: 6, y: 8 }]), { middle: { x: 3, y: 4 }, apart: 10 });
  assert.deepEqual(fingers([{ x: 5, y: 5 }]), { middle: { x: 5, y: 5 }, apart: 0 });
});
