/* global __dirname */
const assert = require("node:assert/strict");
const path = require("node:path");
const { test } = require("node:test");

const logic = require(
  path.resolve(__dirname, "../../../.mobile-test-build/mobile/src/features/conversations/addingUploads.js"),
);
const photo = (key) => ({ key, picked: { uri: `file:///${key}.jpg`, name: `${key}.jpg`, mediaType: "image/jpeg" } });

test("a picked photo is there at once, says how far it has got, and never runs back", () => {
  let held = logic.startAdding([], [photo("a"), photo("b")]);
  assert.deepEqual(held.map((each) => each.done), [0, 0]);
  held = logic.addingAt(logic.addingAt(held, "a", 0.5), "a", 0.25);
  assert.equal(held[0].done, 0.5);
  assert.equal(logic.stillAdding(held), true);
});

test("one that did not go stays with its reason, and can be tried again", () => {
  let held = logic.addingFailed(logic.addingAt(logic.startAdding([], [photo("a")]), "a", 0.5), "a", "The desktop didn’t answer.");
  assert.equal(held[0].failed, "The desktop didn’t answer.");
  assert.equal(logic.stillAdding(held), false);
  assert.equal(logic.notAdded(held), true);
  held = logic.addingAgain(held, "a");
  assert.deepEqual([held[0].done, held[0].failed, held[0].picked.name], [0, undefined, "a.jpg"]);
  assert.deepEqual(logic.addingGone(held, "a"), []);
});
