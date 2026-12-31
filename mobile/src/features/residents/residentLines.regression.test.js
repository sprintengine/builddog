/* global __dirname */
const assert = require("node:assert/strict");
const path = require("node:path");
const { test } = require("node:test");

// What the Dog bots screens say, and which button leads to them.

const root = path.resolve(__dirname, "../../../.mobile-test-build/mobile/src/features");
const lines = require(path.join(root, "residents/residentLines.js"));
const askLines = require(path.join(root, "residents/residentAskLines.js"));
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

test("the Dog bots button is there only where agents are on", () => {
  const off = { residents: snapshot("off") };
  assert.equal(lines.agentsAreOn([{ agents: off }]), false);
  assert.equal(lines.agentsAreOn([{ agents: { residents: snapshot("policy") } }]), false);
  assert.equal(lines.agentsAreOn([{ agents: off }, { agents: { residents: snapshot("on") } }]), true);
});

const choice = (environmentId, chosenAt, here = false) => ({ environmentId, name: environmentId, chosenAt, here });
const desktop = (id, agents) => ({
  session: { deviceId: id, desktopName: id, environmentId: `env-${id}` },
  agents: { residents: snapshot("on"), home: null, reach: "up", ...agents },
});
const placeOf = (desktops, lookingAt = "air") => {
  const place = lines.newResidentPlace(desktops, lookingAt);
  return place && [place.state, place.name];
};

test("a new one is made on the home machine, whichever desktop the phone looks at, and else on that one", () => {
  const mini = desktop("mini", { home: choice("env-mini", 5, true) });
  const air = desktop("air", { home: choice("env-mini", 5) });
  assert.deepEqual(placeOf([air, mini]), ["ready", "mini"]);
  assert.deepEqual(placeOf([desktop("air"), desktop("mini")]), ["ready", "air"], "none is chosen");
  // A desktop that was away for the latest choice still names the one before it.
  assert.deepEqual(placeOf([desktop("air", { home: choice("env-air", 4, true) }), mini]), ["ready", "mini"]);
  // The desktop that the phone looks at is away, and another one knows the choice.
  assert.deepEqual(placeOf([desktop("air", { home: undefined, reach: "away", residents: null }), mini]), ["ready", "mini"]);
  assert.equal(placeOf([desktop("air", { home: undefined, reach: "asking", residents: null })]), null);
});

test("a home machine that can't take a new one says why", () => {
  const air = desktop("air", { home: choice("env-mini", 5) });
  const at = (agents) => placeOf([air, desktop("mini", agents)]);
  assert.deepEqual(at({ reach: "away" }), ["away", "mini"], "what it last said does not count");
  assert.deepEqual(at({ residents: snapshot("off") }), ["off", "mini"]);
  assert.deepEqual(at({ residents: snapshot("policy") }), ["policy", "mini"]);
  assert.deepEqual(at({ residents: null }), ["refused", "mini"]);
  assert.equal(at({ residents: null, home: undefined, reach: "asking" }), null);
  assert.deepEqual(placeOf([air]), ["away", "env-mini"], "this phone is not paired with it");
  assert.equal(lines.noNewResidentLine({ state: "away", name: "mini" }), "Can’t reach mini. New dog bots are made there.");
  assert.equal(lines.noNewResidentLine({ state: "ready", name: "mini" }), null);
});

test("a home machine that speaks another version says what to update, not that it is out of reach", () => {
  const stale = [{ deviceId: "mini", desktopName: "mini", kind: "update-desktop", since: 1 }];
  const away = { state: "away", name: "mini", session: { deviceId: "mini" } };
  const line = lines.noNewResidentLine(away, stale);
  assert.match(line, /^mini has an older version of BuildDog/u);
  assert.doesNotMatch(line, /Can’t reach/u);
  assert.match(lines.noNewResidentLine(away, [{ ...stale[0], kind: "not-answering" }]), /Can’t reach mini/u);
  assert.match(lines.noNewResidentLine({ ...away, session: null }, stale), /Can’t reach mini/u);
});

test("an open maker follows the home machine to another desktop, and stays when only the connection drops", () => {
  const madeOn = (desktops) => {
    const place = lines.newResidentPlace(desktops, "air");
    const on = lines.makerDesktop(place, desktops[1].session);
    return on && on.deviceId;
  };
  const air = (home) => desktop("air", { home });
  assert.equal(madeOn([air(choice("env-mini", 5)), desktop("mini")]), "mini");
  assert.equal(madeOn([air(choice("env-mini", 5)), desktop("mini", { reach: "away" })]), "mini", "it dropped");
  assert.equal(madeOn([desktop("air", { home: undefined, reach: "asking" }), desktop("mini", { home: undefined })]), "mini", "nothing is known");
  assert.equal(madeOn([air(choice("env-air", 6, true)), desktop("mini", { home: choice("env-mini", 5, true) })]), "air");
  assert.equal(madeOn([air(choice("env-air", 6, true)), desktop("mini")].map((each, at) => (at ? each : { ...each, agents: { ...each.agents, residents: snapshot("off") } }))), null, "the new one can't take it");
  assert.equal(madeOn([air(choice("env-box", 6)), desktop("mini")]), null, "this phone is not paired with the new one");
});

test("every desktop's dog bots are one list, the home machine's first, and the others name their computer", () => {
  const listed = (desktops) =>
    lines
      .listedResidents(desktops, lines.newResidentPlace(desktops, "air"))
      .map(({ session, resident: { name }, computer }) => [session.deviceId, name, computer]);
  const air = desktop("air", { home: choice("env-mini", 5), residents: snapshot("on", [resident()]) });
  const mini = desktop("mini", { home: choice("env-mini", 5, true), residents: snapshot("on", [resident({ name: "Moss" })]) });
  assert.deepEqual(listed([air, mini, desktop("box", { residents: snapshot("off") })]), [
    ["mini", "Moss", null],
    ["air", "Biscuit", "air"],
  ]);
  assert.deepEqual(listed([desktop("air", { residents: snapshot("on", [resident()]) })]), [["air", "Biscuit", null]]);
  assert.equal(lines.residentSpoken(resident(), "air"), "Biscuit, air, All four sites are up.");
});

test("the step that the computer is on is said until it runs", () => {
  assert.equal(lines.computerStep({ state: "making", steps: ["Building", "Starting"], problem: null }), "Starting");
  assert.equal(lines.computerStep({ state: "making", steps: [], problem: null }), "Setting up a computer for your dog bots");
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

test("what an agent waits for is the chat's card, and what it was given is listed", () => {
  const key = { name: "shop", title: "Shop key", reason: "To read orders.", sites: ["https://api.example.com"] };
  const chat = { chat: "11111111-2222-3333-4444-555555555555:c1", title: "Fix login", machine: "mac-mini" };
  const waiting = resident({ keys: [{ ...key, state: "waiting" }], chats: [{ ...chat, state: "waiting" }] });
  const [forKey, forChat, ...rest] = askLines.waitingAsks(waiting);
  assert.equal(rest.length, 0);
  assert.deepEqual([forKey.kind, forKey.ask.name, forKey.ask.fields[0].hidden], ["key", "shop", true]);
  assert.match(forKey.line, /until you remove it or delete Biscuit.*only to api\.example\.com/);
  assert.deepEqual([forChat.kind, forChat.ask.title, forChat.ask.fields], ["chat", "Let Biscuit write to “Fix login” on mac-mini?", []]);
  assert.deepEqual(askLines.holdings(waiting), []);
  const given = resident({ keys: [{ ...key, state: "saved" }], chats: [{ ...chat, state: "allowed" }] });
  assert.deepEqual(askLines.waitingAsks(given), []);
  assert.deepEqual(
    askLines.holdings(given).map((each) => [each.title, each.about]),
    [["Shop key", "api.example.com"], ["Fix login", "On mac-mini, with full access"]],
  );
  // A chat that is left to its agent's own settings says so, and not that it has full access.
  assert.match(forChat.ask.reason, /has full access/);
  const own = { ...chat, ownSettings: true, state: "waiting" };
  assert.match(askLines.waitingAsks(resident({ chats: [own] }))[0].ask.reason, /runs on its agent's own settings/);
  assert.equal(
    askLines.holdings(resident({ chats: [{ ...own, state: "allowed" }] }))[0].about,
    "On mac-mini, on its agent's own settings",
  );
  // A desktop that keeps no keys and offers no other chats says nothing of them.
  assert.deepEqual([askLines.waitingAsks(resident()), askLines.holdings(resident())], [[], []]);
});
