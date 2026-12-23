/* global __dirname */
const assert = require("node:assert/strict");
const path = require("node:path");
const { test } = require("node:test");

// What the Agents screens say, and which button leads to them.

const root = path.resolve(__dirname, "../../../.mobile-test-build/mobile/src/features");
const lines = require(path.join(root, "residents/residentLines.js"));
const { routineLine } = require(path.join(root, "residents/routineLines.js"));
const { buildNotices, splitNotices } = require(path.join(root, "notices/noticesLogic.js"));

const resident = (more = {}) => ({
  id: "r1",
  name: "Biscuit",
  state: "idle",
  needs: null,
  lastLine: "All four sites are up.",
  lastAt: 5,
  unread: false,
  ...more,
});
const snapshot = (availability, residents = []) => ({ availability, residents, routines: [], computer: { state: "none", steps: [], problem: null } });

test("a row says what the agent needs first, then that it works, and else its last message", () => {
  assert.equal(lines.residentLine(resident({ state: "needs-you", needs: "sign in to the shop" })), "Needs you: sign in to the shop");
  assert.equal(lines.residentLine(resident({ state: "needs-you" })), "Needs you");
  assert.equal(lines.residentLine(resident({ state: "working" })), "Working · All four sites are up.");
  assert.equal(lines.residentLine(resident({ state: "asleep" })), "All four sites are up.");
  assert.equal(lines.residentLine(resident({ lastLine: " " })), "Ready to start");
  assert.match(lines.residentLine(resident({ state: "failed" })), /went wrong/);
});

test("a screen reader hears what the face shows", () => {
  assert.equal(lines.residentSpoken(resident({ state: "asleep", unread: true })), "Biscuit, All four sites are up., asleep, new message");
});

test("the Agents button takes Dog's place only where agents are on", () => {
  const off = { residents: snapshot("off"), dog: true };
  assert.equal(lines.agentsAreOn([{ agents: off }]), false);
  assert.equal(lines.agentsAreOn([{ agents: { residents: snapshot("policy"), dog: false } }]), false);
  assert.equal(lines.agentsAreOn([{ agents: off }, { agents: { residents: snapshot("on"), dog: false } }]), true);
});

test("a desktop is listed for its agents or for Dog, and one with neither is left out", () => {
  const groups = lines.agentsGroups([
    { session: "mini", agents: { residents: snapshot("on", [resident()]), dog: true } },
    { session: "air", agents: { residents: snapshot("off"), dog: true } },
    { session: "box", agents: { residents: null, dog: false } },
  ]);
  assert.deepEqual(groups.map((group) => [group.session, group.dog, group.on, group.residents.length]), [
    ["mini", true, true, 1],
    ["air", true, false, 0],
  ]);
});

test("the step that the computer is on is said until it runs", () => {
  assert.equal(lines.computerStep({ state: "making", steps: ["Building", "Starting"], problem: null }), "Starting");
  assert.equal(lines.computerStep({ state: "making", steps: [], problem: null }), "Setting up a computer for your agents");
  assert.equal(lines.computerStep({ state: "stopped", steps: [], problem: null }), "Waking up");
  assert.equal(lines.computerStep({ state: "running", steps: ["Ready"], problem: null }), null);
});

test("the browser says whose turn it is, and which site is open", () => {
  const view = { available: true, open: true, url: null, title: null, control: "agent", help: null };
  assert.equal(lines.browserLine("Biscuit", view), "Biscuit is using the browser");
  assert.equal(lines.browserLine("Biscuit", { ...view, help: { reason: "Please sign in.", since: 1 } }), "Please sign in.");
  assert.match(lines.browserLine("Biscuit", { ...view, control: "you" }), /in control$/);
  assert.equal(lines.siteOf("https://Example.com/login?a=1"), "example.com");
  assert.equal(lines.siteOf("https://bank.example@evil.example/"), "evil.example", "the part before an @ is not the site");
  assert.equal(lines.siteOf("about:blank"), null);
});

test("on the painting, what has no ground of its own is put on a bubble", () => {
  assert.equal(lines.onBubble({ kind: "message", role: "assistant" }), true);
  assert.equal(lines.onBubble({ kind: "message", role: "user" }), false);
  assert.equal(lines.onBubble({ kind: "tools" }), true);
  assert.equal(lines.onBubble({ kind: "diff" }), false, "a row that may draw nothing gets no empty bubble");
});

test("a routine says when it runs, and what matters of it now", () => {
  const routine = { schedule: { cron: "0 8 * * 1", timezone: "UTC" }, pausedAt: null, lastRun: null };
  const when = routineLine(routine, null);
  assert.equal(routineLine(routine, "in 3h"), `${when} · next in 3h`);
  assert.equal(routineLine({ ...routine, pausedAt: 1 }, null), `Paused · ${when}`);
  assert.match(routineLine({ ...routine, lastRun: { at: 1, ok: false, message: "No network" } }, "in 3h"), /No network$/);
});

test("an agent that needs the person is on the bell, and leads to its chat", () => {
  const residents = [
    { deviceId: "mini", resident: resident({ state: "needs-you", needs: "sign in" }) },
    { deviceId: "mini", resident: resident({ id: "r2" }) },
  ];
  const { needsYou } = splitNotices(buildNotices({ chats: [], residents, openedAt: {}, now: 10 }), []);
  assert.equal(needsYou.length, 1);
  assert.deepEqual([needsYou[0].title, needsYou[0].message, needsYou[0].at], ["Biscuit needs you", "sign in", 5]);
  assert.deepEqual(needsYou[0].target, { deviceId: "mini", residentId: "r1" });
});
