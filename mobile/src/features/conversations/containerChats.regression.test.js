/* global __dirname */
const assert = require("node:assert/strict");
const path = require("node:path");
const test = require("node:test");

// The chats in a paired desktop's chat containers: listed from the desktop's
// own list, under an id that names the container beside the desktop, and
// opened with the desktop's session pointed at the server in the container.

const buildRoot = path.resolve(__dirname, "../../../.mobile-test-build/mobile");
const {
  chatSessionOf,
  containerChatDeviceId,
  containerChatRows,
  containerOfDeviceId,
  desktopIdOf,
} = require(path.join(buildRoot, "src/features/conversations/containerChats.js"));
const { chatHostMark } = require(path.join(buildRoot, "src/features/conversations/chatMarks.js"));

const desktop = {
  deviceId: "device-1",
  desktopName: "mac-mini",
  baseUrl: "http://mac-mini.example.ts.net:7001",
  deviceToken: "mctn_token",
  pairedAt: "2026-12-01T00:00:00.000Z",
  tailnetScopes: ["conversation:read"],
  environmentId: "env-desktop",
};

test("a container chat's id names the desktop and the container, and a desktop's own id names no container", () => {
  const id = containerChatDeviceId("device-1", "env-box_1");
  assert.deepEqual(containerOfDeviceId(id), { deviceId: "device-1", environmentId: "env-box_1" });
  assert.equal(desktopIdOf(id), "device-1");
  assert.equal(containerOfDeviceId("device-1"), null);
  assert.equal(desktopIdOf("device-1"), "device-1");
  // Nothing that is not an environment id is read as one.
  assert.equal(containerOfDeviceId("device-1#not an id"), null);
});

test("a container chat opens with its desktop's session, pointed at the container and listed under its own id", () => {
  const id = containerChatDeviceId("device-1", "env-box");
  const session = chatSessionOf([desktop], id);
  assert.equal(session.baseUrl, desktop.baseUrl);
  assert.equal(session.deviceToken, desktop.deviceToken);
  assert.equal(session.deviceId, id);
  assert.equal(session.container, "env-box");
  assert.equal(chatSessionOf([desktop], "device-1"), desktop);
  assert.equal(chatSessionOf([], id), undefined);
});

test("a container chat's row is any chat's row, wearing the container as where it runs, with nothing to settle", () => {
  const rows = containerChatRows({
    deviceId: "device-1",
    desktopName: "mac-mini",
    chats: [
      {
        environmentId: "env-box",
        place: null,
        stopped: true,
        workspace: { id: "w1", name: "Fix the build", folderPath: "/home/node/work/acme" },
        conversations: [{ workspaceId: "w1", agentId: "a1", title: "a1", phase: "idle", updatedAt: 1, createdAt: 1 }],
        readAt: 1,
      },
      {
        environmentId: "env-far",
        place: "build-box",
        stopped: false,
        conversations: [{ workspaceId: "w2", agentId: "a2", title: "a2", phase: "running", updatedAt: 1, createdAt: 1 }],
        readAt: 1,
      },
    ],
  });
  assert.equal(rows.length, 2);
  const [local, far] = rows;
  assert.equal(local.deviceId, containerChatDeviceId("device-1", "env-box"));
  assert.equal(local.projectName, "acme");
  assert.equal(local.workspaceTitle, "Fix the build");
  assert.equal(local.settleable, false);
  assert.equal(local.snoozable, false);
  assert.equal(local.canMarkUnread, false);
  assert.equal(local.movable, undefined);
  const mark = chatHostMark(local.thread.host);
  assert.equal(mark.kind, "container");
  assert.equal(mark.label, "Container on mac-mini");
  assert.equal(chatHostMark(far.thread.host).label, "Container on build-box");
  // No workspace read: the row goes without a project pill, as any chat's does.
  assert.equal(far.projectName, null);
});
