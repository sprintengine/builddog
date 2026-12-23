const assert = require("node:assert/strict");
const { test } = require("node:test");
const {
  questionAnswer,
  questionAnswers,
  declinedWithWords,
  questionDismissable,
  questionStep,
} = require("../../../.mobile-test-build/mobile/src/features/conversations/questionStepLogic.js");
const { projectPhoneConversation } = require("../../../.mobile-test-build/mobile/src/features/conversations/conversationLogic.js");

test("a part's answer is its picks in order, then the typed words, trimmed", () => {
  assert.equal(questionAnswer(["Red", "Blue"], "  teal  "), "Red, Blue, teal");
  assert.equal(questionAnswer(["Red"], "   "), "Red");
  assert.equal(questionAnswer(undefined, "only words"), "only words");
  assert.equal(questionAnswer(undefined, undefined), "");
});

test("every part's answer goes back keyed by its whole question text", () => {
  assert.deepEqual(
    questionAnswers(
      ["Which colour?", "Which size?", "Anything else?"],
      { "Which colour?": ["Red"], "Which size?": ["S", "M"] },
      { "Anything else?": "no" },
    ),
    { "Which colour?": "Red", "Which size?": "S, M", "Anything else?": "no" },
  );
});

test("a lone question is asked as before: no count, no Back, just Submit once answered", () => {
  assert.deepEqual(questionStep({ step: 0, answers: [""] }), {
    index: 0,
    meta: null,
    back: false,
    primary: "submit",
    label: "Submit answers",
    primaryEnabled: false,
  });
  assert.equal(questionStep({ step: 0, answers: ["Red"] }).primaryEnabled, true);
  assert.equal(questionStep({ step: 0, answers: ["Red"], header: "Colour" }).meta, null);
});

test("several parts are asked one at a time, with Next until the last", () => {
  const first = questionStep({ step: 0, answers: ["", "", ""] });
  assert.equal(first.meta, "1 of 3");
  assert.equal(first.back, false);
  assert.equal(first.primary, "next");
  assert.equal(first.label, "Next");
  assert.equal(first.primaryEnabled, false, "Next waits for this part's answer");
  assert.equal(questionStep({ step: 0, answers: ["Red", "", ""] }).primaryEnabled, true, "later parts need not be answered yet");

  const middle = questionStep({ step: 1, answers: ["Red", "", ""], header: "Size" });
  assert.equal(middle.meta, "Size · 2 of 3", "the part's header leads the count, as on the desktop");
  assert.equal(middle.back, true);
  assert.equal(middle.primaryEnabled, false);
});

test("the last part submits, and only once every part has an answer", () => {
  const last = questionStep({ step: 2, answers: ["Red", "S", "no"] });
  assert.equal(last.meta, "3 of 3");
  assert.equal(last.back, true);
  assert.equal(last.primary, "submit");
  assert.equal(last.label, "Submit answers");
  assert.equal(last.primaryEnabled, true);
  assert.equal(questionStep({ step: 2, answers: ["Red", "  ", "no"] }).primaryEnabled, false, "an earlier part emptied on Back blocks the submit");
  assert.equal(questionStep({ step: 2, answers: ["Red", "S", ""] }).primaryEnabled, false);
});

test("a step outside the parts is held inside them, and no parts submit nothing", () => {
  assert.equal(questionStep({ step: 7, answers: ["a", "b"] }).index, 1);
  assert.equal(questionStep({ step: -1, answers: ["a", "b"] }).index, 0);
  assert.equal(questionStep({ step: Number.NaN, answers: ["a", "b"] }).index, 0);
  const none = questionStep({ step: 0, answers: [] });
  assert.equal(none.primary, "submit");
  assert.equal(none.primaryEnabled, false);
  assert.equal(none.meta, null);
});

test("only a question that the agent does not wait for can be dismissed, and it stays gone when the chat is opened again", () => {
  const event = (seq, type, payload) => ({ id: `event-${seq}`, seq, sessionId: "session", workspaceId: "workspace", agentId: "agent", createdAt: seq, type, payload });
  const asked = (seq, requestId, more) => event(seq, "approval_requested", { turnId: "turn", requestId, kind: "question", questions: [{ question: "Red or Blue?" }], ...more });
  const events = [
    event(1, "turn_started", { turnId: "turn" }),
    asked(2, "open", { blocking: false }),
    asked(3, "waiting"),
    event(4, "approval_requested", { turnId: "turn", requestId: "tool", kind: "tool" }),
  ];
  const offered = (canOperate) =>
    projectPhoneConversation(events).pending.filter((item) => questionDismissable(item, canOperate)).map((item) => item.id);
  assert.deepEqual(offered(true), ["open"]);
  assert.deepEqual(offered(false), []);
  // The composer stays under a permission or a plan, whose card words decline.
  assert.deepEqual(projectPhoneConversation(events).pending.filter(declinedWithWords).map((item) => item.id), ["tool"]);
  events.push(event(5, "turn_completed", { turnId: "turn" }));
  assert.deepEqual(offered(true), ["open"]);
  // What the desktop records for a dismissal. With nothing pending, the composer is drawn again.
  events.push(event(6, "approval_resolved", { requestId: "open", approved: false }), event(7, "session_closed"));
  assert.deepEqual(projectPhoneConversation(events).pending, []);
});
