/* global __dirname */
const assert = require("node:assert/strict");
const Module = require("node:module");
const path = require("node:path");
const { afterEach, test } = require("node:test");

// The phone's client of a server's projects, against a fake desktop that
// speaks the real frames.

Module._load = ((load) =>
  function (request, ...rest) {
    if (request === "expo-file-system/legacy") return {};
    return load.call(this, request, ...rest);
  })(Module._load);

const build = path.resolve(__dirname, "../../.mobile-test-build/mobile/src");
const { createProjectsApi } = require(path.join(build, "api/projects.js"));
const { watchDesktopChatList } = require(path.join(build, "api/desktopConversations.js"));
const { closeDesktopStudios } = require(path.join(build, "api/desktopStudio.js"));
const { fakeDesktopStudio } = require(path.join(build, "__verify__/fakeDesktopStudio.js"));

afterEach(() => closeDesktopStudios());

const choices = { name: "Shop front", glyph: "cube", hue: 45, repositories: ["/Users/dev/acme"] };
const target = (name) => ({ baseUrl: `http://${name}.example.ts.net:7001`, deviceToken: `mctn_${name}` });
const studio = (answer) =>
  fakeDesktopStudio({ scopes: ["workspaces:read", "workspaces:operate", "conversation:read"], answer });
const options = (desktop) => ({ fetchImpl: desktop.fetchImpl, WebSocket: desktop.WebSocket });
async function until(check) {
  const end = Date.now() + 4_000;
  while (!check()) {
    if (Date.now() > end) throw new Error("timed out");
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
}

test("projects are read, made, changed and deleted on the server that keeps them", async () => {
  const project = { ...choices, id: "p1" };
  const desktop = studio((method) =>
    method === "projects.list" ? { projects: [project] } : method === "projects.delete" ? {} : { project },
  );
  const api = createProjectsApi(target("one"), options(desktop));
  assert.deepEqual(await api.list(), [project]);
  assert.deepEqual((await api.create(choices)).data, project);
  await api.update("p1", { name: "Till" });
  await api.delete("p1");
  await api.pauseRoutine("p1", "r1", true);
  await api.deleteRoutine("p1", "r1");
  const [, made, changed, deleted, paused, dropped] = desktop.requests;
  assert.deepEqual({ ...made.params, commandId: "" }, { ...choices, commandId: "" });
  assert.deepEqual({ ...changed.params, commandId: "" }, { id: "p1", name: "Till", commandId: "" });
  assert.equal(deleted.method, "projects.delete");
  assert.equal(paused.method, "projects.routine.pause");
  assert.deepEqual({ ...paused.params, commandId: "" }, { id: "p1", routineId: "r1", paused: true, commandId: "" });
  assert.equal(dropped.method, "projects.routine.delete");
  assert.deepEqual({ ...dropped.params, commandId: "" }, { id: "p1", routineId: "r1", commandId: "" });
});

test("a picture goes with a project, and is read back by its name as something to draw", async () => {
  const desktop = studio((method) =>
    method === "projects.picture" ? { dataBase64: "AAAA" } : { project: { ...choices, id: "p1", picture: "mark" } },
  );
  const api = createProjectsApi(target("four"), options(desktop));
  await api.create({ ...choices, picture: { dataBase64: "AAAA" } });
  await api.update("p1", { picture: null });
  assert.equal(await api.picture("p1", "mark"), "data:image/png;base64,AAAA");
  const [made, taken, asked] = desktop.requests;
  assert.deepEqual(made.params.picture, { dataBase64: "AAAA" });
  assert.equal(taken.params.picture, null);
  assert.deepEqual(asked.params, { id: "p1", picture: "mark" });
});

test("a refusal comes back in the server's words", async () => {
  const desktop = studio(() => ({ error: { code: "conflict", message: "Its chat is still starting." } }));
  const answer = await createProjectsApi(target("two"), options(desktop)).delete("p1");
  assert.equal(answer.ok, false);
  assert.equal(answer.message, "Its chat is still starting.");
});

test("a project changed on another device is a change to the list, and what the server says first is not", async () => {
  const desktop = studio(() => ({}));
  let changes = 0;
  const stop = watchDesktopChatList(target("three"), () => (changes += 1), options(desktop));
  await until(() => [...desktop.subscriptions.values()].includes("projects.changed"));
  desktop.push("projects.changed", { projects: [] });
  desktop.push("projects.changed", { projects: [{ ...choices, id: "p1" }] });
  await until(() => changes > 0);
  assert.equal(changes, 1);
  stop();
});
