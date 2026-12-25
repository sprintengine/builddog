/* global __dirname */
const assert = require("node:assert/strict");
const Module = require("node:module");
const path = require("node:path");
const { afterEach, test } = require("node:test");

// The phone's client of a desktop's long-lived agents, and of their browser on
// the server in their container, against a fake desktop that speaks the real
// frames.

Module._load = ((load) =>
  function (request, ...rest) {
    if (request === "expo-file-system/legacy") return {};
    return load.call(this, request, ...rest);
  })(Module._load);

const build = path.resolve(__dirname, "../../.mobile-test-build/mobile/src");
const api = require(path.join(build, "api/residents.js"));
const { closeDesktopStudios, holdCarriedStudio } = require(path.join(build, "api/desktopStudio.js"));
const { fakeDesktopStudio } = require(path.join(build, "__verify__/fakeDesktopStudio.js"));

const { STUDIO_SCOPES } = require(
  path.resolve(__dirname, "../../.mobile-test-build/packages/studio-protocol/src/scopes.js"),
);
const OWNERS = STUDIO_SCOPES.filter((scope) => scope !== "access:manage");
const snapshot = (name, availability = "on") => ({
  availability,
  residents: name ? [{ id: "r1", name }] : [],
  routines: [],
  computer: { state: "none", steps: [], problem: null },
});
const view = { available: true, open: true, url: "https://example.com", title: null, control: "agent", help: null };

afterEach(() => closeDesktopStudios());

async function until(check, what) {
  const end = Date.now() + 4_000;
  while (!check()) {
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`);
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
}

let desktops = 0;
function fixture(answers = {}, options = {}) {
  const desktop = fakeDesktopStudio({
    owner: true,
    scopes: OWNERS,
    container: () => ({ status: 200 }),
    answer: (method, params, carried) => {
      const answer = answers[method];
      if (typeof answer === "function") return answer(params, carried);
      if (answer !== undefined) return answer;
      if (method === "residents.list") return snapshot("Biscuit");
      if (method === "computer.state") return view;
      return {};
    },
    ...options,
  });
  const target = { baseUrl: `http://residents-${++desktops}:4100`, deviceToken: "mctn_example" };
  return { desktop, target, studio: { fetchImpl: desktop.fetchImpl, WebSocket: desktop.WebSocket } };
}
const following = (desktop, topic) => [...desktop.subscriptions.values()].filter((entry) => entry === topic).length;

test("a desktop's agents are read, then heard as they change, on one subscription for every screen", async () => {
  const { desktop, target, studio } = fixture();
  let heard = 0;
  const stops = [1, 2].map(() => api.watchDesktopAgents(target, () => (heard += 1), studio));
  await until(() => api.desktopAgents(target).residents, "the agents");
  assert.equal(api.desktopAgents(target).residents.residents[0].name, "Biscuit");
  assert.equal(following(desktop, "residents.changed"), 1);
  const before = heard;
  desktop.push("residents.changed", snapshot("Moss"));
  await until(() => api.desktopAgents(target).residents.residents[0].name === "Moss", "the change");
  assert.equal(heard, before + 2);
  stops[0]();
  assert.equal(following(desktop, "residents.changed"), 1);
  stops[1]();
  await until(() => following(desktop, "residents.changed") === 0, "the subscription to end");
  assert.equal(api.desktopAgents(target).residents.residents[0].name, "Moss", "the next screen draws at once");
});

test("the home machine is read with them and heard as it changes, and a desktop that does not answer is away", async () => {
  const home = { environmentId: "env-mini", name: "mac-mini", chosenAt: 1, here: false };
  const { desktop, target, studio } = fixture({ "homeMachine.state": { home } });
  const stop = api.watchDesktopAgents(target, () => undefined, studio);
  await until(() => api.desktopAgents(target).home, "the home machine");
  assert.deepEqual(api.desktopAgents(target).home, home);
  assert.equal(api.desktopAgents(target).reach, "up");
  desktop.push("homeMachine.changed", { home: null });
  await until(() => api.desktopAgents(target).home === null, "the change");
  stop();
  await until(() => following(desktop, "homeMachine.changed") === 0, "the subscription to end");

  const gone = fixture({}, { ticketStatus: () => 503 });
  const leave = api.watchDesktopAgents(gone.target, () => undefined, gone.studio);
  await until(() => api.desktopAgents(gone.target).reach === "away", "the desktop to count as away");
  leave();
});

test("coming back to a chat wakes its computer, and makes none where the computer was deleted meanwhile", async () => {
  let chat = { environmentId: "env-agents", workspaceId: "w-1", agentId: "a-1" };
  const opened = [];
  const { target, studio } = fixture({
    "residents.list": () => ({ ...snapshot(null), residents: [{ id: "r1", name: "Biscuit", chat }] }),
    "residents.open": ({ id }) => {
      opened.push(id);
      return { resident: { id, name: "Biscuit", chat } };
    },
  });
  const residents = api.createResidentsApi(target, studio);
  assert.equal((await residents.wake("r1")).ok, true);
  assert.deepEqual(opened, ["r1"]);
  chat = null;
  assert.equal((await residents.wake("r1")).ok, true);
  assert.deepEqual(opened, ["r1"]);
});

test("a slow answer to the first read does not replace what was heard since", async () => {
  let answer;
  const { desktop, target, studio } = fixture({ "residents.list": () => new Promise((resolve) => (answer = resolve)) });
  const stop = api.watchDesktopAgents(target, () => undefined, studio);
  await until(() => answer, "the read");
  desktop.push("residents.changed", snapshot("Moss"));
  await until(() => api.desktopAgents(target).residents, "the change");
  answer(snapshot("Biscuit"));
  await new Promise((resolve) => setTimeout(resolve, 30));
  assert.equal(api.desktopAgents(target).residents.residents[0].name, "Moss");
  stop();
});

test("the agents are read again when the connection comes back", async () => {
  let name = "Biscuit";
  const { desktop, target, studio } = fixture({ "residents.list": () => snapshot(name) });
  const stop = api.watchDesktopAgents(target, () => undefined, studio);
  await until(() => api.desktopAgents(target).residents, "the agents");
  name = "Plum";
  desktop.cut();
  await until(() => api.desktopAgents(target).residents.residents[0].name === "Plum", "the agents again");
  stop();
});

test("a desktop without agents, and a guest's pairing, are asked nothing about them", async () => {
  for (const options of [{ withoutCapabilities: ["residents"] }, { owner: false }]) {
    const { desktop, target, studio } = fixture({}, options);
    const stop = api.watchDesktopAgents(target, () => undefined, studio);
    await until(() => desktop.openSockets().length === 1, "the connection");
    await new Promise((resolve) => setTimeout(resolve, 40));
    assert.equal(api.desktopAgents(target).residents, null);
    assert.ok(!desktop.requests.some((request) => request.method.startsWith("residents.")));
    stop();
  }
});

test("each command has an id of its own, and a refusal comes back in the desktop's words", async () => {
  const { desktop, target, studio } = fixture({
    "residents.open": { error: { code: "conflict", message: "Docker isn't running." } },
  });
  const residents = api.createResidentsApi(target, studio);
  assert.deepEqual(await residents.open("r1").then(({ ok, message }) => ({ ok, message })), {
    ok: false,
    message: "Docker isn't running.",
  });
  await residents.pauseRoutine("t1", true);
  await residents.runRoutine("t1");
  const sent = desktop.requests.filter((request) => request.method.startsWith("residents."));
  assert.deepEqual(sent.map((request) => request.method), ["residents.open", "residents.routine.pause", "residents.routine.run"]);
  assert.equal(new Set(sent.map((request) => request.params.commandId)).size, 3);
});

test("the browser is followed on the container's server, a picture at a time, until it is stopped", async () => {
  const { desktop, target, studio } = fixture();
  const container = { ...target, container: "env-box" };
  const release = holdCarriedStudio(container);
  const views = [];
  const frames = [];
  const watch = api.watchComputer(
    container,
    "r1",
    { maxWidth: 1170, onView: (heard) => views.push(heard), onFrame: (frame) => frames.push(frame) },
    studio,
  );
  await until(() => views.length && following(desktop, "computer.frames"), "the browser");
  assert.equal(new URL(desktop.socketUrls[0]).pathname, "/tailnet/v1/environments/env-box/studio");
  desktop.push("computer.frames", { seq: 7, jpeg: "AA==", width: 1000, height: 500 });
  await until(() => frames.length, "a picture");
  const seen = () => desktop.requests.filter((request) => request.method === "computer.frameSeen");
  assert.equal(seen().length, 0, "nothing is acknowledged before it is drawn");
  watch.seen(7);
  await until(() => seen().length, "the acknowledgement");
  assert.deepEqual(seen()[0].params, { resident: "r1", seq: 7 });
  watch.stop();
  await until(() => desktop.subscriptions.size === 0, "the browser to be let go");
  release();
});

test("the browser is followed again after a first connection that failed, and after one that closed for good", async () => {
  let status = 503;
  const { desktop, target, studio } = fixture({}, { container: () => ({ status }) });
  const container = { ...target, container: "env-box" };
  const computer = api.createComputerApi(container, "r1", studio);
  let release = holdCarriedStudio(container);
  const frames = [];
  const watch = api.watchComputer(
    container,
    "r1",
    { maxWidth: 1170, onView: () => undefined, onFrame: (frame) => frames.push(frame) },
    studio,
  );
  await until(() => desktop.ticketBodies.length === 1, "the first try");
  assert.equal((await computer.take()).ok, false);
  status = 200;
  // Something else connects, as the chat under the browser does.
  assert.equal((await computer.take()).ok, true);
  await until(() => following(desktop, "computer.frames") === 1, "the pictures");
  release();
  await until(() => desktop.openSockets().length === 0, "the connection to close");
  release = holdCarriedStudio(container);
  desktop.subscriptions.clear();
  assert.equal((await computer.take()).ok, true);
  await until(() => following(desktop, "computer.frames") === 1, "the pictures again");
  assert.equal(following(desktop, "computer.changed"), 1);
  desktop.push("computer.frames", { seq: 1, jpeg: "AA==", width: 1000, height: 500 });
  await until(() => frames.length === 1, "a picture");
  watch.stop();
  await until(() => desktop.subscriptions.size === 0, "the browser to be let go");
  release();
});

test("a chat that the container does not list yet is said so, not opened", async () => {
  const thread = { workspaceId: "w1", agentId: "a1" };
  const { target, studio } = fixture({ "conversation.list": { conversations: [thread] } });
  const container = { ...target, container: "env-box" };
  const release = holdCarriedStudio(container);
  assert.equal((await api.readResidentThread(container, thread, studio)).ok, true);
  const missing = await api.readResidentThread(container, { workspaceId: "w1", agentId: "a2" }, studio);
  assert.equal(missing.ok, false);
  assert.match(missing.message, /isn't ready yet/);
  release();
});
