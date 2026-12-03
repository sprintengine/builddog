const assert = require("node:assert/strict");
const { test } = require("node:test");
const {
  skillIntoDraft,
  skillsPillCount,
} = require("../../../.mobile-test-build/mobile/src/features/conversations/chatSkillsLogic.js");
const { chatSkillsCard } = require("../../../.mobile-test-build/packages/conversation-timeline/src/chatSkills.js");
const quotes = require("../../../.mobile-test-build/mobile/src/shared/quotes/chat-quotes.js");

const token = (n) => quotes.quoteToken({ turnId: "t", n, quote: `passage ${n}`, exact: `passage ${n}`, prefix: "", suffix: "", comment: "" });

test("a picked skill opens the message, so the CLI runs it with what was typed after it", () => {
  assert.equal(skillIntoDraft("", { name: "run" }), "/run ");
  assert.equal(skillIntoDraft("fix the flaky test", { name: "github:file-pr" }), "/github:file-pr fix the flaky test");
  // A Codex skill goes in as its own text.
  assert.equal(skillIntoDraft("", { name: "deploy", insertText: "$deploy " }), "$deploy ");
});

test("a draft that opens with quoted passages keeps them first, and the skill follows as words", () => {
  const draft = `${token(1)} why does it run twice?`;
  const next = skillIntoDraft(draft, { name: "run" });
  assert.ok(next.startsWith(token(1)), "the quote stays first");
  assert.ok(next.endsWith("why does it run twice? the run skill "), next);
});

test("a draft that already opens with a skill keeps it first, and the next follows as words", () => {
  assert.equal(skillIntoDraft("/run fix it", { name: "dataviz" }), "/run fix it the dataviz skill ");
  assert.equal(skillIntoDraft("$deploy now", { name: "run" }), "$deploy now the run skill ");
});

test("the pill counts the skills only once the sheet has read them", () => {
  assert.equal(skillsPillCount({ state: "idle" }), null);
  assert.equal(skillsPillCount({ state: "loading" }), null);
  assert.equal(skillsPillCount({ state: "failed", message: "no" }), null);
  assert.equal(skillsPillCount({ state: "ready", skills: [{ name: "run" }, { name: "dataviz" }] }), 2);
});

test("the sheet groups and orders as the desktop's card does", () => {
  const skills = [{ name: "run" }, { name: "github:file-pr" }, { name: "dataviz" }];
  const card = chatSkillsCard(skills, [{ name: "github:file-pr", at: 2 }], "");
  assert.deepEqual(card.recent.map((skill) => skill.name), ["github:file-pr"]);
  assert.deepEqual(card.groups.map((group) => [group.kind, group.title]), [["own", null], ["plugin", "github"]]);
  assert.deepEqual(card.groups[0].skills.map((skill) => skill.name), ["dataviz", "run"]);
});
