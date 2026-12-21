/* global __dirname */
const assert = require("node:assert/strict");
const path = require("node:path");
const test = require("node:test");

// The chats on a paired desktop's WSL distributions, SSH machines and
// containers made by hand: listed under an id that names the machine beside
// the desktop, kept apart from a chat container's id, opened with the
// desktop's session pointed at the machine, and drawn with the machine's
// glyph and name.

const buildRoot = path.resolve(__dirname, "../../../.mobile-test-build/mobile");
const { machineChatDeviceId, machineChatSessionsOf, machineChatThreads, machineOfDeviceId } = require(
  path.join(buildRoot, "src/features/conversations/machineChats.js"),
);
const { chatListIdOf, chatSessionOf, containerChatDeviceId, containerOfDeviceId, desktopIdOf } = require(
  path.join(buildRoot, "src/features/conversations/containerChats.js"),
);
const { chatHostMark } = require(path.join(buildRoot, "src/features/conversations/chatMarks.js"));
const { studioTargetOf } = require(path.join(buildRoot, "src/api/desktopStudio.js"));

const desktop = {
  deviceId: "device-1",
  desktopName: "mac-mini",
  baseUrl: "http://mac-mini.example.ts.net:7001",
  deviceToken: "mctn_token",
  pairedAt: "2026-12-01T00:00:00.000Z",
  tailnetScopes: ["machine:operate"],
  environmentId: "env-desktop",
};
const ubuntu = { environmentId: "env-ubuntu", name: "Ubuntu", kind: "wsl" };
const box = { environmentId: "env-box", name: "build-box", kind: "ssh" };
const handMade = { environmentId: "env-made", name: "Scratch", kind: "container" };

test("a machine chat's id names the desktop and the machine, and is never read as a container's", () => {
  const id = machineChatDeviceId("device-1", "env-ubuntu");
  assert.deepEqual(machineOfDeviceId(id), { deviceId: "device-1", environmentId: "env-ubuntu" });
  assert.equal(containerOfDeviceId(id), null);
  assert.equal(desktopIdOf(id), "device-1");
  // A machine's chats are its own list's; a container's are its desktop's.
  assert.equal(chatListIdOf(id), id);
  assert.equal(chatListIdOf(containerChatDeviceId("device-1", "env-box")), "device-1");
  assert.equal(chatListIdOf("device-1"), "device-1");
  assert.equal(machineOfDeviceId(containerChatDeviceId("device-1", "env-box")), null);
  assert.equal(machineOfDeviceId("device-1"), null);
  assert.equal(machineOfDeviceId("device-1#m:not an id"), null);
});

test("a machine chat opens with its desktop's session, pointed at the machine and listed under its own id", () => {
  const id = machineChatDeviceId("device-1", "env-ubuntu");
  const session = chatSessionOf([desktop], id);
  assert.equal(session.baseUrl, desktop.baseUrl);
  assert.equal(session.deviceToken, desktop.deviceToken);
  assert.equal(session.deviceId, id);
  assert.equal(session.machine, "env-ubuntu");
  assert.equal(session.container, undefined);
  assert.deepEqual(studioTargetOf(session), {
    baseUrl: desktop.baseUrl,
    deviceToken: desktop.deviceToken,
    machine: "env-ubuntu",
  });
  assert.equal(chatSessionOf([], id), undefined);
});

test("each machine of a desktop is read through the desktop's session under the machine's chat id", () => {
  const read = machineChatSessionsOf(desktop, [ubuntu, box, { environmentId: "not an id", name: "Odd", kind: "wsl" }]);
  assert.deepEqual(
    read.map(({ session }) => [session.deviceId, session.machine, session.desktopName]),
    [
      [machineChatDeviceId("device-1", "env-ubuntu"), "env-ubuntu", "mac-mini"],
      [machineChatDeviceId("device-1", "env-box"), "env-box", "mac-mini"],
    ],
    "a machine whose id cannot be carried in a chat id is left out",
  );
});

test("a machine's chats wear the machine's glyph and name, which its own server leaves off", () => {
  const thread = { workspaceId: "w", agentId: "a", title: "a", phase: "idle", host: { id: "local", kind: "desktop", label: "Local", color: "blue" } };
  const marks = [ubuntu, box, handMade].map((machine) => chatHostMark(machineChatThreads(machine, [thread])[0].host));
  assert.deepEqual(
    marks.map((mark) => [mark.kind, mark.label]),
    [
      ["wsl", "Ubuntu"],
      ["server", "build-box"],
      ["container", "Scratch"],
    ],
  );
  assert.equal(thread.host.id, "local", "the thread that was read is not changed");
});

test("a machine chat that waits on the person rings the bell, and the notice opens it on the machine", () => {
  const { buildChatRows } = require(path.join(buildRoot, "src/features/conversations/conversationListLogic.js"));
  const { buildNotices } = require(path.join(buildRoot, "src/features/notices/noticesLogic.js"));
  const [{ session }] = machineChatSessionsOf(desktop, [ubuntu]);
  const rows = buildChatRows({
    deviceId: session.deviceId,
    desktopName: session.desktopName,
    environmentId: ubuntu.environmentId,
    threads: machineChatThreads(ubuntu, [
      { workspaceId: "w", agentId: "a", title: "Fix the build", phase: "waiting_for_approval", updatedAt: 1_000, createdAt: 1 },
    ]),
    workspaces: null,
    manage: true,
  });
  const [notice] = buildNotices({ chats: rows, openedAt: {}, now: 2_000 });
  assert.equal(notice.lane, "needs-you");
  assert.equal(notice.target.deviceId, machineChatDeviceId("device-1", "env-ubuntu"));
  assert.equal(chatSessionOf([desktop], notice.target.deviceId).machine, "env-ubuntu");
});
