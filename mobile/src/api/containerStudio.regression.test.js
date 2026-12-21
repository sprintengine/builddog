/* global __dirname */
const assert = require("node:assert/strict");
const Module = require("node:module");
const path = require("node:path");
const { test } = require("node:test");

// A chat in one of a paired desktop's chat containers, as the phone opens it:
// the ticket names the container, the socket opens on the path the desktop
// carries to it, and the connection is held only while the chat is open and
// the app is in front. Driven against a fake desktop that speaks the real
// frames (`fakeDesktopStudio`).

Module._load = ((load) =>
  function (request, ...rest) {
    if (request === "expo-file-system/legacy") return {};
    return load.call(this, request, ...rest);
  })(Module._load);

const buildRoot = path.resolve(__dirname, "../../.mobile-test-build/mobile");
const { createDesktopConversationsApi } = require(path.join(buildRoot, "src/api/desktopConversations.js"));
const {
  CONTAINER_TICKET_TIMEOUT_MS,
  closeDesktopStudios,
  desktopStudio,
  heldForEachCall,
  holdCarriedStudio,
  holdCarriedWhileInFront,
} = require(path.join(buildRoot, "src/api/desktopStudio.js"));
const { fakeDesktopStudio } = require(path.join(buildRoot, "src/__verify__/fakeDesktopStudio.js"));

const key = { workspaceId: "workspace", agentId: "agent" };
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
async function until(check, what, ms = 4_000) {
  const end = Date.now() + ms;
  while (!check()) {
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`);
    await sleep(5);
  }
}

let desktops = 0;
function fixture(options = {}) {
  const desktop = fakeDesktopStudio({
    answer: (method) => (method === "containerChats.list" ? { chats: [] } : {}),
    follow: () => [
      { type: "snapshot", page: { events: [], hasMore: false, beforeCursor: null }, generation: "g1" },
      { type: "synchronized", seq: 0, generation: "g1" },
    ],
    container: () => ({ status: 200 }),
    ...options,
  });
  const base = { baseUrl: `http://mac-mini-${++desktops}:4100`, deviceToken: "mctn_example" };
  const target = { ...base, container: "env-box" };
  const studio = { fetchImpl: desktop.fetchImpl, WebSocket: desktop.WebSocket };
  const api = createDesktopConversationsApi(target, studio);
  const states = [];
  const details = [];
  const open = () =>
    api.open(key, 0, {
      onState: (state, detail) => {
        states.push(state);
        details.push(detail);
      },
      onFrame: () => undefined,
    });
  return { desktop, base, target, studio, api, states, details, open };
}

test("the phone waits on a container's ticket as long as the desktop takes to start it", () => {
  assert.equal(CONTAINER_TICKET_TIMEOUT_MS, 240_000);
});

test("a container chat opens only while it is held, on the path that the desktop carries to the container", async () => {
  const f = fixture();
  const stream = f.open();
  await sleep(30);
  assert.equal(f.desktop.socketUrls.length, 0, "nothing is opened while no screen holds the container");
  const release = holdCarriedStudio(f.target);
  await until(() => f.states.at(-1) === "live", "the chat to be live");
  assert.deepEqual(f.desktop.ticketBodies.at(-1), { environmentId: "env-box" });
  assert.equal(new URL(f.desktop.socketUrls.at(-1)).pathname, "/tailnet/v1/environments/env-box/studio");
  // The desktop's own Studio is a connection of its own, bought with an empty ticket body.
  await desktopStudio(f.base, f.studio);
  assert.deepEqual(f.desktop.ticketBodies.at(-1), {});
  assert.equal(new URL(f.desktop.socketUrls.at(-1)).pathname, "/tailnet/v1/studio");
  stream.close();
  release();
  closeDesktopStudios();
});

test("letting the container go closes its connection, and holding it again opens a new one", async () => {
  const f = fixture();
  const stream = f.open();
  let release = holdCarriedStudio(f.target);
  await until(() => f.states.at(-1) === "live", "the chat to be live");
  const sockets = f.desktop.socketUrls.length;
  release();
  await until(() => f.states.at(-1) !== "live", "the chat to leave live");
  await sleep(1_200);
  assert.equal(f.desktop.socketUrls.length, sockets, "no socket is opened while nothing holds the container");
  release = holdCarriedStudio(f.target);
  stream.foreground(60_000);
  await until(() => f.states.at(-1) === "live", "the chat to be live again");
  assert.equal(f.desktop.socketUrls.length, sockets + 1);
  stream.close();
  release();
  closeDesktopStudios();
});

test("the app in the background lets the container go, and back in front holds it again", () => {
  let listener = null;
  const appState = {
    currentState: "active",
    addEventListener: (_type, next) => {
      listener = next;
      return { remove: () => (listener = null) };
    },
  };
  const f = fixture();
  const stop = holdCarriedWhileInFront(appState, f.target);
  // Held: an ask is answered at once rather than waiting.
  let asked = desktopStudio(f.target, f.studio);
  return asked
    .then(async (client) => {
      listener("inactive");
      assert.equal(await desktopStudio(f.target, f.studio), client, "a glance away keeps the connection");
      listener("background");
      await client.closed.catch(() => undefined);
      let answered = false;
      asked = desktopStudio(f.target, f.studio).then((next) => {
        answered = true;
        return next;
      });
      await sleep(30);
      assert.equal(answered, false, "in the background nothing connects to the container");
      listener("active");
      const next = await asked;
      assert.notEqual(next, client);
      stop();
      assert.equal(listener, null);
    })
    .finally(() => closeDesktopStudios());
});

test("a container that is gone stops the chat with the desktop's words", async () => {
  const f = fixture({ container: () => ({ status: 404, message: "That chat's container is not there any more." }) });
  const stream = f.open();
  const release = holdCarriedStudio(f.target);
  await until(() => f.states.at(-1) === "unavailable", "the chat to stop");
  assert.equal(f.details.at(-1), "That chat's container is not there any more.");
  stream.close();
  release();
  closeDesktopStudios();
});

test("the desktop's container chats are read from its list, and not asked of a desktop that does not list them", async () => {
  const f = fixture();
  const own = createDesktopConversationsApi(f.base, f.studio);
  assert.deepEqual(await own.containerChats(), []);
  assert.equal(f.desktop.requests.filter((request) => request.method === "containerChats.list").length, 1);
  closeDesktopStudios();

  const older = fixture({ withoutCapabilities: ["container-chat-list"] });
  const api = createDesktopConversationsApi(older.base, older.studio);
  assert.deepEqual(await api.containerChats(), []);
  assert.equal(older.desktop.requests.filter((request) => request.method === "containerChats.list").length, 0);
  closeDesktopStudios();
});

test("a machine's chats are listed through the desktop, each read holding the machine's connection only while it runs", async () => {
  const desktop = fakeDesktopStudio({
    owner: true,
    container: (environmentId) => (environmentId === "env-ubuntu" ? { status: 200 } : { status: 404, message: "No such server." }),
    answer: (method, _params, carried) =>
      method === "conversation.list"
        ? { conversations: [{ workspaceId: "w", agentId: carried ?? "desktop", phase: "idle", title: "chat" }] }
        : {},
  });
  const studio = { fetchImpl: desktop.fetchImpl, WebSocket: desktop.WebSocket };
  const target = { baseUrl: `http://mac-mini-${++desktops}:4100`, deviceToken: "mctn_example", machine: "env-ubuntu" };
  const api = heldForEachCall(target, createDesktopConversationsApi(target, studio), 0);
  const listed = await api.list();
  assert.deepEqual(listed.map((thread) => thread.agentId), ["env-ubuntu"], "the machine's own server answers");
  assert.deepEqual(desktop.ticketBodies.at(-1), { environmentId: "env-ubuntu" });
  assert.equal(new URL(desktop.socketUrls.at(-1)).pathname, "/tailnet/v1/environments/env-ubuntu/studio");
  await until(() => desktop.openSockets().length === 0, "the machine's socket to close once the read is done");
  // Asked again, the read opens a connection of its own.
  await api.list();
  assert.equal(desktop.socketUrls.length, 2);
  await until(() => desktop.openSockets().length === 0, "the second read's socket to close");
  // A machine that the desktop does not reach fails the read, and holds nothing after it.
  const gone = { ...target, machine: "env-gone" };
  await assert.rejects(heldForEachCall(gone, createDesktopConversationsApi(gone, studio), 0).list(), /No such server/u);
  // The desktop's own Studio needs no hold, and is handed back as it is.
  const own = createDesktopConversationsApi({ baseUrl: target.baseUrl, deviceToken: target.deviceToken }, studio);
  assert.equal(heldForEachCall({ baseUrl: target.baseUrl, deviceToken: target.deviceToken }, own), own);
  closeDesktopStudios();
});
