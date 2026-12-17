/* global __dirname, Buffer */
// A paired desktop's doors from the phone, on the Studio protocol: listed
// from what its extensions contribute, a rail glyph read through
// `extension.content`, and a door's frame drawn and called through the same
// methods that a paired desktop window uses.
const assert = require("node:assert/strict");
const path = require("node:path");
const { test } = require("node:test");

const buildRoot = path.resolve(__dirname, "../../.mobile-test-build");
const { doorRailIcon, doorStudio, listDoors } = require(path.join(buildRoot, "mobile/src/api/extensionDoors.js"));
const { fakeDesktopStudio } = require(path.join(buildRoot, "mobile/src/__verify__/fakeDesktopStudio.js"));

let desktops = 0;
const target = () => ({ baseUrl: `http://mac-mini-${++desktops}:4100`, deviceToken: "mctn_example" });

const contributions = {
  extensions: [
    {
      id: "sprintengine.canvas",
      revision: "r7",
      extension: { name: "Canvas", contributes: { doors: [{ id: "boards", title: "Canvas", entry: "c.js", railIcon: "rail.svg", sidebar: true }] } },
    },
  ],
  failures: {},
};
const svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><rect width="24" height="24" fill="#7c5cff"/></svg>';

test("the phone lists the doors of a desktop that draws frames for its pairing", async () => {
  const desktop = fakeDesktopStudio({
    scopes: ["conversation:read", "extensions:read"],
    answer: (method) => (method === "extension.contributions" ? contributions : {}),
  });
  const listed = await listDoors(target(), { fetchImpl: desktop.fetchImpl, WebSocket: desktop.WebSocket });
  assert.ok(listed.ok);
  assert.deepEqual(
    listed.data.map((door) => [door.extensionId, door.doorId, door.title, door.sidebar, door.railIcon, door.revision]),
    [["sprintengine.canvas", "boards", "Canvas", true, true, "r7"]],
  );
});

test("a desktop that does not draw frames lists no doors and is not asked for them", async () => {
  const desktop = fakeDesktopStudio({
    scopes: ["conversation:read", "extensions:read"],
    withoutCapabilities: ["extension-frames"],
    answer: () => contributions,
  });
  const listed = await listDoors(target(), { fetchImpl: desktop.fetchImpl, WebSocket: desktop.WebSocket });
  assert.deepEqual(listed, { ok: true, data: [] });
  assert.ok(!desktop.requests.some((request) => request.method === "extension.contributions"));
});

test("a door's rail glyph is asked for once and comes back drawable", async () => {
  const desktop = fakeDesktopStudio({
    scopes: ["conversation:read", "extensions:read"],
    answer: (method) =>
      method === "extension.content" ? { kind: "railIcon", src: `data:image/svg+xml;base64,${Buffer.from(svg).toString("base64")}` } : contributions,
  });
  const options = { fetchImpl: desktop.fetchImpl, WebSocket: desktop.WebSocket };
  const where = target();
  const [door] = (await listDoors(where, options)).data;
  const icon = await doorRailIcon(where, door, options);
  await doorRailIcon(where, door, options);
  assert.match(icon.svg, /<rect/u);
  const asked = desktop.requests.filter((request) => request.method === "extension.content");
  assert.equal(asked.length, 1);
  assert.deepEqual(asked[0].params, { moduleId: "sprintengine.canvas", kind: "railIcon", id: "boards" });
});

test("a door's frame is asked for, and each host call is sent with the frame and a command id", async () => {
  const desktop = fakeDesktopStudio({
    scopes: ["conversation:read", "extensions:read"],
    answer: (method) =>
      method === "extension.frame" ? { hash: "sha256-abc", html: "<!doctype html>" } : { ok: true, result: { value: 3 } },
  });
  const studio = doorStudio(target(), { fetchImpl: desktop.fetchImpl, WebSocket: desktop.WebSocket });
  const frame = await studio.frame({ moduleId: "sprintengine.canvas", point: "doors", id: "boards", theme: "builddog-dark" });
  assert.equal(frame.hash, "sha256-abc");
  const answer = await studio.call({ moduleId: "sprintengine.canvas", frame: frame.hash, method: "storage.get", params: { key: "k" } });
  assert.deepEqual(answer, { ok: true, result: { value: 3 } });
  const call = desktop.requests.find((request) => request.method === "extension.call");
  assert.equal(call.params.frame, "sha256-abc");
  assert.equal(call.params.method, "storage.get");
  assert.equal(typeof call.params.commandId, "string");
});

test("a host call that cannot reach the desktop is answered as unavailable, never thrown", async () => {
  const desktop = fakeDesktopStudio({
    scopes: ["conversation:read", "extensions:read"],
    answer: () => ({ error: { code: "unavailable", message: "Gone." } }),
  });
  const studio = doorStudio(target(), { fetchImpl: desktop.fetchImpl, WebSocket: desktop.WebSocket });
  const answer = await studio.call({ moduleId: "m", frame: "h", method: "storage.get" });
  assert.equal(answer.ok, false);
  assert.equal(answer.code, "unavailable");
});
