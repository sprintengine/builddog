/* global __dirname */
const assert = require("node:assert/strict");
const path = require("node:path");
const { test } = require("node:test");

const build = path.resolve(__dirname, "../../../.mobile-test-build/mobile/src/features/residents");
const { createControlKeeper } = require(path.join(build, "control.js"));

function fixture() {
  const calls = [];
  let answer;
  const keeper = createControlKeeper({
    take: () => {
      calls.push("take");
      return new Promise((resolve) => (answer = resolve));
    },
    handBack: async () => {
      calls.push("handBack");
      return { ok: true };
    },
  });
  return { calls, keeper, answer: (result) => answer(result) };
}

test("leaving while the ask for control is on its way hands the page back", () => {
  const { calls, keeper } = fixture();
  void keeper.take();
  keeper.leave("agent");
  assert.deepEqual(calls, ["take", "handBack"]);
});

test("leaving in control hands the page back", () => {
  const { calls, keeper } = fixture();
  keeper.leave("you");
  assert.deepEqual(calls, ["handBack"]);
});

test("a person who only watched, or was refused, hands nothing back", async () => {
  const watched = fixture();
  watched.keeper.leave("agent");
  watched.keeper.leave("someone-else");
  assert.deepEqual(watched.calls, []);
  const refused = fixture();
  const asked = refused.keeper.take();
  refused.answer({ ok: false, message: "No." });
  await asked;
  refused.keeper.leave("agent");
  assert.deepEqual(refused.calls, ["take"]);
});
