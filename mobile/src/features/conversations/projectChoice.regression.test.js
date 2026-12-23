const assert = require("node:assert/strict");
const { test } = require("node:test");
const {
  currentProjectKey,
  newChatDesktops,
  projectPlaces,
  projectRows,
} = require("../../../.mobile-test-build/mobile/src/features/conversations/projectChoiceLogic.js");

const all = { noProject: true, folder: true, newProject: true, gitClone: true };
const project = (key) => ({ key, projectName: key.slice(1), folderPath: key, workspaceId: `w${key}`, worktree: null });
const projects = [project("/web"), project("/api")];

test("the buttons are a folder, Git and a new project, each only where the desktop allows it", () => {
  assert.deepEqual(projectPlaces(all), ["folder", "git", "new"]);
  assert.deepEqual(projectPlaces({ ...all, gitClone: false }), ["folder", "new"]);
  assert.deepEqual(projectPlaces({ noProject: true, folder: false, newProject: false, gitClone: false }), []);
});

test("the projects keep their order, with the current one ticked and No project last", () => {
  const rows = projectRows({ projects, startsIn: all, scheduled: false, current: "/api" });
  assert.deepEqual(
    rows.map((row) => [row.key, row.selected]),
    [
      ["/web", false],
      ["/api", true],
      ["none", false],
    ],
  );
  assert.equal(projectRows({ projects, startsIn: all, scheduled: false, current: "none" }).at(-1).selected, true);
});

test("a schedule is never offered No project, nor is a desktop that does not take it", () => {
  assert.equal(projectRows({ projects, startsIn: all, scheduled: true }).length, 2);
  assert.equal(projectRows({ projects, startsIn: { ...all, noProject: false }, scheduled: false }).length, 2);
});

test("New lists each desktop that it may start on, and one that is not answering", () => {
  const desktops = [
    { deviceId: "ready", canStart: true },
    { deviceId: "asleep", canStart: true },
    { deviceId: "never-heard", canStart: false },
    { deviceId: "not-allowed", canStart: false },
    { deviceId: "expired", canStart: true },
    { deviceId: "unknown", canStart: true },
  ];
  const statuses = {
    ready: { kind: "ready", words: "Connected" },
    asleep: { kind: "offline", words: "Offline · 8 min" },
    "never-heard": { kind: "offline", words: "Offline" },
    "not-allowed": { kind: "ready", words: "Connected" },
    expired: { kind: "signed-out", words: "Session expired" },
  };
  assert.deepEqual(
    newChatDesktops(desktops, (deviceId) => statuses[deviceId] ?? null).map((entry) => [
      entry.desktop.deviceId,
      entry.offline,
      entry.trouble,
    ]),
    [
      ["ready", false, null],
      ["asleep", true, null],
      ["never-heard", true, null],
      ["expired", false, "Session expired"],
      ["unknown", false, null],
    ],
  );
});

test("the current project is found by its folder, however New came to it", () => {
  const workspaces = [
    { workspaceId: "main", folderPath: "/Code/Web/", projectFolder: null },
    { workspaceId: "tree", folderPath: "/pool/web-02", projectFolder: "/Code/Web" },
  ];
  assert.equal(currentProjectKey(workspaces, { kind: "project", workspaceId: "main" }), "/code/web");
  assert.equal(currentProjectKey(workspaces, { kind: "project", workspaceId: "tree" }), "/code/web");
  assert.equal(currentProjectKey([], { kind: "folder", folder: "/Code/Web", repository: true }), "/code/web");
  assert.equal(currentProjectKey([], { kind: "project", workspaceId: "main" }), null);
  assert.equal(currentProjectKey(workspaces, { kind: "none" }), "none");
});
