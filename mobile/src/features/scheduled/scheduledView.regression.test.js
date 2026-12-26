const assert = require("node:assert/strict");
const { test } = require("node:test");

const { rowActing, rowDone, scheduledView } = require("../../../.mobile-test-build/mobile/src/features/scheduled/scheduledView");

const mini = { name: "mac-mini", agents: null, failed: true };

test("a desktop that did not answer is named, never read as having nothing scheduled", () => {
  assert.deepEqual(scheduledView({ loading: false, desktops: [mini] }), { show: "nothing", unreachable: ["mac-mini"] });
  // One said none and one said nothing: "none yet" would still be a claim about both.
  assert.deepEqual(scheduledView({ loading: false, desktops: [mini, { name: "build-box", agents: 0, failed: false }] }), {
    show: "nothing",
    unreachable: ["mac-mini"],
  });
});

test("what the others answered is still listed beside it", () => {
  assert.deepEqual(scheduledView({ loading: false, desktops: [mini, { name: "build-box", agents: 2, failed: false }] }), {
    show: "list",
    unreachable: ["mac-mini"],
  });
});

test("a missed read keeps the rows of the last one", () => {
  assert.deepEqual(scheduledView({ loading: false, desktops: [{ name: "build-box", agents: 2, failed: true }] }), {
    show: "list",
    unreachable: [],
  });
});

test("none is said when every desktop said it, and nothing before the first read", () => {
  assert.equal(scheduledView({ loading: false, desktops: [{ name: "build-box", agents: 0, failed: false }] }).show, "none");
  assert.equal(scheduledView({ loading: true, desktops: [] }).show, "loading");
});

test("a schedule is busy by itself: another can be acted on meanwhile, and the same one not twice", () => {
  const running = rowActing({}, "mac/a", "run");
  assert.equal(rowActing(running, "mac/a", "pause"), null);
  const both = rowActing(running, "box/b", "pause");
  assert.deepEqual(both, { "mac/a": "run", "box/b": "pause" });
  assert.deepEqual(rowDone(both, "mac/a"), { "box/b": "pause" });
});
