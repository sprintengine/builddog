const assert = require("node:assert/strict");
const { test } = require("node:test");
const build = "../../../.mobile-test-build/mobile/src/features/conversations";
const { mayFollowElsewhere, openedSubagent, sessionElsewhere, subagentDeviceId } = require(`${build}/threadPlaces.js`);
const { findArtifactOwner } = require(`${build}/chatArtifacts.js`);

// A project's thread on another of the person's machines: which machine the
// phone opens it on, what its way back leads to, and what is left when the
// phone doesn't reach that machine.

const session = (deviceId, environmentId, more = {}) => ({
  deviceId,
  environmentId,
  desktopName: deviceId,
  baseUrl: `http://${deviceId}:4100`,
  deviceToken: "mctn_example",
  status: "online",
  tailnetScopes: ["machine:operate"],
  ...more,
});
const phone = (more = {}) => ({
  rows: [],
  sessions: [session("mac-mini", "env-mac-mini"), session("dev-macbook-air", "env-air")],
  shared: null,
  ...more,
});
const thread = (elsewhere, more = {}) => ({
  workspaceId: "home-side",
  agentId: "tax",
  title: "Check the tax rounding",
  task: "Check the tax rounding",
  providerId: "codex-agent",
  modelId: "default",
  readOnly: false,
  status: "working",
  startedAt: 1,
  ...(elsewhere ? { elsewhere: { machine: "build-box", ...elsewhere } } : {}),
  ...more,
});
const home = {
  deviceId: "mac-mini",
  thread: { workspaceId: "shop", agentId: "lead", title: "Storefront", host: { id: "wsl", kind: "wsl", label: "Ubuntu" } },
  name: "Storefront",
  main: true,
};

test("a thread on another machine opens there, under the id it has there, with the way back to its project", () => {
  const opened = openedSubagent(thread({ environmentId: "env-air", chatId: "far-chat" }), home, phone());
  assert.equal(opened.deviceId, "dev-macbook-air");
  assert.equal(opened.thread.workspaceId, "far-chat");
  assert.equal(opened.thread.agentId, "tax");
  assert.equal(opened.thread.title, "Check the tax rounding");
  assert.equal(opened.thread.host, undefined, "the project's machine is not where it runs");
  assert.deepEqual(opened.parent, {
    agentId: "lead",
    name: "Storefront",
    main: true,
    at: { deviceId: "mac-mini", workspaceId: "shop" },
  });
});

test("a thread beside its project opens as every sub-agent does", () => {
  const opened = openedSubagent(thread(null, { failure: { kind: "auth_expired" }, status: "failed" }), home, phone());
  assert.equal(opened.deviceId, "mac-mini");
  assert.equal(opened.thread.workspaceId, "home-side");
  assert.deepEqual(opened.thread.host, home.thread.host);
  assert.deepEqual(opened.parent, { agentId: "lead", name: "Storefront", main: true, signedOut: true });
});

test("every way that the phone reaches a machine leads to its threads", () => {
  const at = (environmentId, more) => subagentDeviceId(thread({ environmentId, chatId: "far-chat" }), "mac-mini", phone(more));
  assert.equal(at("env-air"), "dev-macbook-air", "a desktop of its own pairing");
  const rows = [{ deviceId: "mac-mini#m:env-ssh" }, { deviceId: "mac-mini#env-container" }];
  assert.equal(at("env-ssh", { rows }), "mac-mini#m:env-ssh", "an SSH machine or a WSL distribution of a desktop");
  assert.equal(at("env-container", { rows }), "mac-mini#env-container", "a chat container of a desktop");
  const far = { environmentId: "env-container", chatId: "far-chat" };
  assert.equal(sessionElsewhere(thread(far), phone({ rows })).container, "env-container");
  assert.equal(sessionElsewhere(thread({ ...far, environmentId: "env-ssh" }), phone({ rows })).machine, "env-ssh");
  // A project on another machine can have a thread on the desktop itself.
  assert.equal(at("env-mac-mini"), "mac-mini");
});

test("a thread that the phone can't open keeps its row and says where it can be opened", () => {
  const away = { away: "tax" };
  assert.deepEqual(openedSubagent(thread({ environmentId: "env-unknown", chatId: "far-chat" }), home, phone()), away);
  assert.deepEqual(openedSubagent(thread({ environmentId: "env-air", chatId: "" }, { status: "queued" }), home, phone()), away, "no chat yet");
  const revoked = phone({ sessions: [session("dev-macbook-air", "env-air", { status: "revoked" })] });
  assert.equal(sessionElsewhere(thread({ environmentId: "env-air", chatId: "far-chat" }), revoked), null);
  assert.equal(sessionElsewhere(thread(null), phone()), null, "one beside its project has the project's own session");
});

test("looking at a project starts no container that rests", () => {
  assert.equal(mayFollowElsewhere({ container: "env-container" }, { status: "completed" }), false);
  assert.equal(mayFollowElsewhere({ container: "env-container" }, { status: "working" }), true);
  assert.equal(mayFollowElsewhere({}, { status: "completed" }), true);
});

test("a link to a project's thread finds the machine that the thread is on", async () => {
  const lead = { workspaceId: "shop", agentId: "lead", title: "Storefront" };
  const api = (elsewhere) => ({ list: async () => [lead], artifacts: { subagents: async () => [thread(elsewhere)] } });
  const far = { environmentId: "env-air", chatId: "far-chat" };
  const target = { workspaceId: "shop", agentId: "tax", under: ["lead"] };
  const owner = await findArtifactOwner(api(far), target);
  assert.equal(owner.environmentId, "env-air");
  assert.equal(owner.thread.workspaceId, "far-chat");
  assert.equal("environmentId" in (await findArtifactOwner(api(null), target)), false);
  assert.equal(await findArtifactOwner(api({ ...far, chatId: "" }), target), null, "it has no chat yet");
  // Its own sub-agents are on its machine, which is another server to ask.
  assert.equal(await findArtifactOwner(api(far), { ...target, agentId: "helper", under: ["lead", "tax"] }), null);
});
