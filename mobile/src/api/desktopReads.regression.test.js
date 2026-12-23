/* global __dirname */
const assert = require("node:assert/strict");
const path = require("node:path");
const test = require("node:test");

// What the phone reads of a desktop beside its chats, on the desktop's Studio
// protocol: the shares, read only where the grant reaches them.

const buildRoot = path.resolve(__dirname, "../../.mobile-test-build/mobile");
const { chooseHomeMachine, readDesktopHomeMachine, readDesktopSnapshot, setDesktopTakesPart } = require(path.join(buildRoot, "src/api/desktopReads.js"));
const { closeDesktopStudios } = require(path.join(buildRoot, "src/api/desktopStudio.js"));
const { fakeDesktopStudio } = require(path.join(buildRoot, "src/__verify__/fakeDesktopStudio.js"));

const share = { id: "serve:443", label: "localhost:5173", url: "https://mac-mini.example.ts.net/", localPort: 5173, machine: "mac-mini" };

let desktops = 0;
const target = () => ({ baseUrl: `http://mac-mini-${++desktops}:4100`, deviceToken: "mctn_example" });

function desktopWith(scopes) {
  return fakeDesktopStudio({
    scopes,
    answer: (method) =>
      method === "shares.list" ? { shares: [share] } : { error: { code: "unknown_method", message: "No method." } },
  });
}

test("a pairing that may read the workspaces reads the shares", async () => {
  const desktop = desktopWith(["workspaces:read"]);
  const read = await readDesktopSnapshot(target(), { fetchImpl: desktop.fetchImpl, WebSocket: desktop.WebSocket });
  assert.ok(read.ok);
  assert.deepEqual(read.data.webTargets, [share]);
  closeDesktopStudios();
});

test("a pairing whose grant does not reach the shares reads none and is not asked for them", async () => {
  const chatsOnly = desktopWith(["conversation:read"]);
  const none = await readDesktopSnapshot(target(), { fetchImpl: chatsOnly.fetchImpl, WebSocket: chatsOnly.WebSocket });
  assert.ok(none.ok);
  assert.deepEqual(none.data.webTargets, []);
  assert.equal(chatsOnly.requests.length, 0);
  closeDesktopStudios();
});

test("a desktop past this app's protocol is said as this app to update, not the desktop", async () => {
  const desktop = fakeDesktopStudio({ answer: () => ({}), window: { protocolVersion: 99, minProtocolVersion: 98 } });
  const refused = await readDesktopSnapshot(target(), { fetchImpl: desktop.fetchImpl, WebSocket: desktop.WebSocket });
  assert.equal(refused.ok, false);
  assert.equal(refused.errorCode, "command_not_supported");
  assert.match(refused.message, /needs BuildDog protocol 98 or newer.*Update this app\./);
  closeDesktopStudios();
});

const homeState = { home: null, takesPart: true, upToDate: false, waiting: [], lastSyncedAt: null, candidates: [] };
const homeDesktop = (over = {}) =>
  fakeDesktopStudio({ scopes: ["files:read", "settings:write"], owner: true, answer: () => homeState, ...over });
const over = (desktop) => ({ fetchImpl: desktop.fetchImpl, WebSocket: desktop.WebSocket });

test("the owner's phone reads how a desktop stands with the home machine, and may change it", async () => {
  const desktop = homeDesktop();
  const at = target();
  assert.deepEqual((await readDesktopHomeMachine(at, over(desktop))).data, { state: homeState, canChange: true });
  await chooseHomeMachine(at, "env-mac-mini", over(desktop));
  await setDesktopTakesPart(at, false, over(desktop));
  const [, choose, takesPart] = desktop.requests;
  assert.equal(choose.method, "homeMachine.choose");
  assert.equal(choose.params.environmentId, "env-mac-mini");
  assert.equal(takesPart.method, "homeMachine.setTakesPart");
  assert.equal(takesPart.params.takesPart, false);
  closeDesktopStudios();
});

test("a pairing that is not the owner's own is told nothing of the home machine, and asks nothing", async () => {
  const desktop = homeDesktop({ scopes: ["workspaces:read", "files:read", "settings:write"], owner: false });
  const read = await readDesktopHomeMachine(target(), over(desktop));
  assert.ok(read.ok);
  assert.equal(read.data, null);
  assert.equal(desktop.requests.length, 0);
  closeDesktopStudios();
});

test("a desktop that does not serve the home machine is said to need an update", async () => {
  const desktop = homeDesktop({ withoutCapabilities: ["home-machine"] });
  const read = await readDesktopHomeMachine(target(), over(desktop));
  assert.deepEqual(read.data, { needsUpdate: true });
  assert.equal(desktop.requests.length, 0);
  closeDesktopStudios();
});
