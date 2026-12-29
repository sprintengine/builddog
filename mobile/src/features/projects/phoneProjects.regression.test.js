/* global __dirname */
const assert = require("node:assert/strict");
const path = require("node:path");
const { test } = require("node:test");

const build = path.resolve(__dirname, "../../../.mobile-test-build/mobile/src");
const {
  firstFolder,
  foldersAfterTap,
  matchesProjectSearch,
  orderedProjects,
  projectFolders,
  projectLine,
  projectNeedsYou,
  projectOfChat,
  projectRoutineLine,
  projectSpoken,
  withProjectThreads,
} = require(path.join(build, "features/projects/phoneProjects.js"));
const { projectsFromSaved, projectsToSave } = require(path.join(build, "features/projects/savedProjectsLogic.js"));
const { buildChatRows, chatsOutsideProjects, pickableProjects } = require(
  path.join(build, "features/conversations/conversationListLogic.js"),
);

const project = (more = {}) => ({
  id: "p1",
  slug: "shop",
  name: "Shop front",
  glyph: "cube",
  hue: 45,
  repositories: ["/Users/dev/acme"],
  createdAt: 1,
  updatedAt: 1,
  sortOrder: 0,
  work: { state: "new", working: 0 },
  deviceId: "one",
  machineName: "mac-mini",
  machineMark: null,
  ...more,
});
const working = { state: "working", working: 2 };

test("a project's row says what it is doing, and an old reading claims no work going on", () => {
  assert.equal(projectLine(project()), "Nothing started yet");
  assert.equal(projectLine(project({ work: working })), "2 working");
  assert.equal(projectLine(project({ work: { state: "working", working: 0 } })), "Working");
  assert.equal(projectLine(project({ work: working, lastKnown: true })), "Was working");
  const asks = project({ work: { state: "question", working: 1 } });
  assert.equal(projectNeedsYou(asks), true);
  assert.equal(projectNeedsYou({ ...asks, lastKnown: true }), false);
  assert.equal(projectSpoken(asks, "mac-mini"), "Project Shop front, mac-mini, Asked you a question");
});

test("projects from several machines keep the person's order, newest first until one is moved", () => {
  const listed = orderedProjects([
    project({ id: "old", createdAt: 1 }),
    project({ id: "new", createdAt: 9, deviceId: "two" }),
    project({ id: "moved up", sortOrder: -1 }),
  ]);
  assert.deepEqual(listed.map(({ id }) => id), ["moved up", "new", "old"]);
  assert.equal(matchesProjectSearch(project(), " FRONT "), true);
});

test("a chat is a project's only on the project's own machine, and a sub-agent of it is not", () => {
  const started = project({ chatId: "w", agentId: "lead" });
  const chat = { deviceId: "one", workspaceId: "w", agentId: "lead" };
  assert.equal(projectOfChat([started], chat), started);
  assert.equal(projectOfChat([started], { ...chat, deviceId: "two" }), null);
  assert.equal(projectOfChat([started], { ...chat, agentId: "helper" }), null);
});

test("a project's chat is off the list of chats, and offers nothing that would take it from its project", () => {
  const thread = (workspaceId) => ({ workspaceId, agentId: workspaceId, title: workspaceId, phase: "idle", updatedAt: 1 });
  const place = (workspaceId, more) => ({ workspaceId, name: workspaceId, projectName: "acme", ...more });
  const rows = buildChatRows({
    deviceId: "one",
    desktopName: "mac-mini",
    threads: [thread("plain"), thread("shop")],
    workspaces: [place("plain"), place("shop", { projectId: "p1" })],
    manage: true,
    move: true,
    transfer: true,
  });
  assert.deepEqual(chatsOutsideProjects(rows).map((row) => row.thread.workspaceId), ["plain"]);
  const shop = rows.find((row) => row.projectId === "p1");
  assert.deepEqual([shop.settleable, shop.snoozable, shop.movable, shop.transferable], [false, false, undefined, undefined]);
  assert.equal(shop.canMarkUnread, true);
  const plain = [rows[0]];
  assert.equal(chatsOutsideProjects(plain), plain, "a list with no project in it is the list itself");
});

test("a project's thread on another machine is off the list there, and leads to its project", () => {
  const row = (deviceId, workspaceId, more = {}) => ({
    deviceId,
    desktopName: deviceId,
    settleable: true,
    snoozable: true,
    movable: true,
    transferable: true,
    canMarkUnread: true,
    ...more,
    thread: { workspaceId, agentId: workspaceId, title: workspaceId, phase: "idle", updatedAt: 1 },
  });
  const rows = [
    row("two", "far", { environmentId: "env-two" }),
    row("two", "own", { environmentId: "env-two" }),
    // The same id on another machine is another chat.
    row("three", "far", { environmentId: "env-three" }),
    row("one#env-container", "boxed"),
    row("old", "far"),
  ];
  const threadsElsewhere = [
    { environmentId: "env-two", chatId: "far", agentId: "tax" },
    { environmentId: "env-container", chatId: "boxed", agentId: "docs" },
    { environmentId: "env-two", chatId: "", agentId: "queued" },
  ];
  const started = project({ chatId: "w", agentId: "lead", threadsElsewhere });
  const marked = withProjectThreads(rows, [started]);
  const listed = (of) => chatsOutsideProjects(of).map((each) => `${each.deviceId}/${each.thread.workspaceId}`);
  assert.deepEqual(listed(marked), ["two/own", "three/far", "old/far"]);
  assert.deepEqual(marked[0].threadOf, { agentId: "lead", name: "Shop front", main: true, at: { deviceId: "one", workspaceId: "w" } });
  const { settleable, snoozable, movable, transferable, canMarkUnread } = marked[0];
  assert.deepEqual([settleable, snoozable, movable, transferable, canMarkUnread], [false, false, undefined, undefined, true]);
  // With the project gone, or out of this phone's reach, the chat is an ordinary one again.
  assert.equal(withProjectThreads(rows, []), rows);
  assert.equal(listed(withProjectThreads(rows, [project({ threadsElsewhere })])).length, rows.length);
});

test("a new project starts in the folder worked in last, and its own folder is listed though no chat names it", () => {
  const known = pickableProjects([
    { workspaceId: "a", projectName: "acme", folderPath: "/Users/dev/acme", projectFrecency: 9, projectLastUsedAt: 1 },
    { workspaceId: "b", projectName: "docs", folderPath: "/Users/dev/docs", projectFrecency: 1, projectLastUsedAt: 5 },
  ]);
  assert.equal(firstFolder(known), "/Users/dev/docs");
  assert.equal(firstFolder([]), null);
  assert.deepEqual(projectFolders(known, ["/Users/dev/acme"]).map(({ name }) => name), ["acme", "docs"]);
  assert.deepEqual(projectFolders(known, ["/Users/dev/acme", "/Users/dev/new"])[0], { path: "/Users/dev/new", name: "new" });
});

test("a tap moves a project to another repository, or adds and takes away when it has several", () => {
  assert.deepEqual(foldersAfterTap(["/a"], "/b", false), ["/b"]);
  assert.deepEqual(foldersAfterTap(["/a"], "/b", true), ["/a", "/b"]);
  assert.deepEqual(foldersAfterTap(["/a", "/b"], "/a", true), ["/b"]);
  assert.deepEqual(foldersAfterTap(["/a"], "/a", true), ["/a"], "the last one stays");
  const full = Array.from({ length: 20 }, (_, index) => `/r${index}`);
  assert.deepEqual(foldersAfterTap(full, "/one-more", true), full, "a server takes no more");
});

test("saved projects come back as an old reading, and a file that is not one holds none", () => {
  const [back] = projectsFromSaved(projectsToSave([project({ work: working })]));
  assert.equal(back.name, "Shop front");
  assert.equal(projectLine(back), "Was working");
  for (const text of ["", "{", "[]", JSON.stringify({ version: 99, projects: [project()] }), JSON.stringify({ version: 1, projects: [{ id: 1 }] })])
    assert.deepEqual(projectsFromSaved(text), []);
});

test("a project's routine that is due says that it waits for the chat", () => {
  const routine = { schedule: { cron: "0 8 * * 1", timezone: "UTC" }, pausedAt: null, lastRun: null, waiting: true };
  assert.equal(projectRoutineLine(routine, "in 3h"), "Starts when the chat is free");
  assert.match(projectRoutineLine({ ...routine, pausedAt: 1 }, null), /^Paused/);
  assert.match(projectRoutineLine({ ...routine, waiting: undefined }, "in 3h"), /next in 3h$/);
});
