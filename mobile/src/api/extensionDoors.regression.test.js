/* global __dirname, Buffer */
// A paired desktop's doors from the phone, on the Studio protocol: listed
// from what its extensions contribute, a rail glyph read through
// `extension.content`, and a door's frame drawn and called through the same
// methods that a paired desktop window uses. The doors of a desktop's WSL
// distributions and SSH machines go the same way, over the connection that
// the desktop carries to the server there.
const assert = require("node:assert/strict");
const path = require("node:path");
const { test } = require("node:test");

const buildRoot = path.resolve(__dirname, "../../.mobile-test-build");
const { doorRailIcon, doorStudio, listDoors } = require(path.join(buildRoot, "mobile/src/api/extensionDoors.js"));
const { fakeDesktopStudio } = require(path.join(buildRoot, "mobile/src/__verify__/fakeDesktopStudio.js"));
const { MACHINE_TICKET_TIMEOUT_MS, closeDesktopStudios, holdCarriedStudio } = require(
  path.join(buildRoot, "mobile/src/api/desktopStudio.js"),
);
const { doorTargetOf } = require(path.join(buildRoot, "mobile/src/features/doors/machineDoors.js"));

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

// The same extension id on the desktop and in its WSL distribution "Ubuntu",
// each with its own title and its own glyph, so that a door read from the
// wrong server shows.
const ubuntu = { environmentId: "env-ubuntu", name: "Ubuntu" };
const wslSvg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><circle cx="12" cy="12" r="10" fill="#e95420"/></svg>';
function tasks(title, revision) {
  return {
    extensions: [
      {
        id: "sprintengine.tasks",
        revision,
        extension: { name: "Tasks", contributes: { doors: [{ id: "board", title, entry: "t.js", railIcon: "rail.svg" }] } },
      },
    ],
    failures: {},
  };
}
const dataUrl = (text) => `data:image/svg+xml;base64,${Buffer.from(text).toString("base64")}`;

/** A desktop that carries the phone to its WSL distribution, which answers for its own extensions. */
function desktopWithWsl() {
  return fakeDesktopStudio({
    scopes: ["conversation:read", "extensions:read"],
    owner: true,
    container: (environmentId) => (environmentId === "env-ubuntu" ? { status: 200 } : { status: 404, message: "No such server." }),
    answer: (method, _params, carried) => {
      const wsl = carried === "env-ubuntu";
      if (method === "extension.contributions") return wsl ? tasks("Tasks in WSL", "w1") : tasks("Tasks", "r1");
      if (method === "extension.content") return { kind: "railIcon", src: dataUrl(wsl ? wslSvg : svg) };
      if (method === "extension.frame") return { hash: wsl ? "sha256-wsl" : "sha256-desk", html: "<!doctype html>" };
      return { ok: true, result: { from: carried ?? "desktop" } };
    },
  });
}

test("a WSL distribution's doors are listed through the desktop, over the connection that it carries there", async () => {
  const desktop = desktopWithWsl();
  const options = { fetchImpl: desktop.fetchImpl, WebSocket: desktop.WebSocket };
  const session = target();
  const machine = doorTargetOf({ session, machine: ubuntu });
  assert.deepEqual(machine, { ...session, machine: "env-ubuntu" });
  const listed = await listDoors(machine, options);
  assert.ok(listed.ok);
  assert.deepEqual(
    listed.data.map((door) => [door.extensionId, door.doorId, door.title]),
    [["sprintengine.tasks", "board", "Tasks in WSL"]],
  );
  // The ticket names the server, and the socket opens on the path that the desktop carries to it.
  assert.deepEqual(desktop.ticketBodies.at(-1), { environmentId: "env-ubuntu" });
  assert.equal(new URL(desktop.socketUrls.at(-1)).pathname, "/tailnet/v1/environments/env-ubuntu/studio");
  // The list holds the machine's connection for its read: one socket, opened for it.
  assert.equal(desktop.socketUrls.length, 1);
  // The desktop's own doors are a connection of their own.
  const own = await listDoors(doorTargetOf({ session, machine: null }), options);
  assert.deepEqual(own.data.map((door) => door.title), ["Tasks"]);
  assert.deepEqual(desktop.ticketBodies.at(-1), {});
  assert.equal(new URL(desktop.socketUrls.at(-1)).pathname, "/tailnet/v1/studio");
  closeDesktopStudios();
});

test("a machine whose server the desktop does not reach lists no doors, and fails quietly", async () => {
  const desktop = desktopWithWsl();
  const listed = await listDoors(doorTargetOf({ session: target(), machine: { environmentId: "env-stopped", name: "Debian" } }), {
    fetchImpl: desktop.fetchImpl,
    WebSocket: desktop.WebSocket,
  });
  assert.equal(listed.ok, false);
  assert.equal(listed.message, "No such server.");
  assert.ok(!desktop.requests.some((request) => request.method === "extension.contributions"));
  // The desktop connects to the server there and gives it time to mint the ticket: the phone waits a little longer.
  assert.ok(MACHINE_TICKET_TIMEOUT_MS > 30_000);
  closeDesktopStudios();
});

test("the same extension's glyph on the desktop and in WSL is read from each, and kept apart", async () => {
  const desktop = desktopWithWsl();
  const options = { fetchImpl: desktop.fetchImpl, WebSocket: desktop.WebSocket };
  const session = target();
  const desk = doorTargetOf({ session, machine: null });
  const wsl = doorTargetOf({ session, machine: ubuntu });
  const [deskDoor] = (await listDoors(desk, options)).data;
  // The same id and the same revision on both servers: only the server tells the glyphs apart.
  const [wslDoor] = (await listDoors(wsl, options)).data.map((door) => ({ ...door, revision: deskDoor.revision }));
  assert.equal(wslDoor.key, deskDoor.key);
  const deskIcon = await doorRailIcon(desk, deskDoor, options);
  const wslIcon = await doorRailIcon(wsl, wslDoor, options);
  assert.match(deskIcon.svg, /<rect/u);
  assert.match(wslIcon.svg, /<circle/u);
  // Each is read once, and asked again of neither.
  assert.equal((await doorRailIcon(wsl, wslDoor, options)).svg, wslIcon.svg);
  assert.equal((await doorRailIcon(desk, deskDoor, options)).svg, deskIcon.svg);
  assert.equal(desktop.requests.filter((request) => request.method === "extension.content").length, 2);
  closeDesktopStudios();
});

test("a WSL door's frame and host calls go to the server there, never to the desktop's own", async () => {
  const desktop = desktopWithWsl();
  const options = { fetchImpl: desktop.fetchImpl, WebSocket: desktop.WebSocket };
  const where = doorTargetOf({ session: target(), machine: ubuntu });
  const release = holdCarriedStudio(where);
  const studio = doorStudio(where, options);
  const frame = await studio.frame({ moduleId: "sprintengine.tasks", point: "doors", id: "board", theme: "builddog-dark" });
  assert.equal(frame.hash, "sha256-wsl");
  const answer = await studio.call({ moduleId: "sprintengine.tasks", frame: frame.hash, method: "storage.get", params: { key: "k" } });
  assert.deepEqual(answer, { ok: true, result: { from: "env-ubuntu" } });
  assert.ok(desktop.socketUrls.every((url) => new URL(url).pathname === "/tailnet/v1/environments/env-ubuntu/studio"));
  assert.ok(desktop.ticketBodies.every((body) => body.environmentId === "env-ubuntu"));
  release();
  closeDesktopStudios();
});

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
async function until(check, what, ms = 2_000) {
  const end = Date.now() + ms;
  while (!check()) {
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`);
    await sleep(5);
  }
}

test("a machine's connection is let go once its doors are listed, after a short linger", async () => {
  const desktop = desktopWithWsl();
  const options = { fetchImpl: desktop.fetchImpl, WebSocket: desktop.WebSocket };
  const where = doorTargetOf({ session: target(), machine: ubuntu });
  assert.ok((await listDoors(where, { ...options, lingerMs: 0 })).ok);
  await until(() => desktop.openSockets().length === 0, "the machine's socket to close");
  // A read that lingers keeps the socket for the glyphs that follow it, and then closes it.
  const [door] = (await listDoors(where, { ...options, lingerMs: 60 })).data;
  assert.equal(desktop.openSockets().length, 1);
  await doorRailIcon(where, door, { ...options, lingerMs: 60 });
  assert.equal(desktop.socketUrls.length, 2, "the glyph is read over the list's connection");
  await until(() => desktop.openSockets().length === 0, "the lingering socket to close");
  closeDesktopStudios();
});

test("an open door holds its machine's connection while it is on screen, and closing it lets it go", async () => {
  const desktop = desktopWithWsl();
  const options = { fetchImpl: desktop.fetchImpl, WebSocket: desktop.WebSocket };
  const where = doorTargetOf({ session: target(), machine: ubuntu });
  const studio = doorStudio(where, options);
  // Nothing connects to the machine until the door holds it.
  let framed = null;
  const asked = studio.frame({ moduleId: "sprintengine.tasks", point: "doors", id: "board", theme: "builddog-dark" }).then((frame) => {
    framed = frame;
    return frame;
  });
  await sleep(30);
  assert.equal(framed, null);
  assert.equal(desktop.socketUrls.length, 0);
  const release = holdCarriedStudio(where);
  assert.equal((await asked).hash, "sha256-wsl");
  // A list that is read while the door is open does not close the door's socket when it is done.
  assert.ok((await listDoors(where, { ...options, lingerMs: 0 })).ok);
  await sleep(30);
  assert.deepEqual(desktop.openSockets().map((url) => new URL(url).pathname), ["/tailnet/v1/environments/env-ubuntu/studio"]);
  assert.deepEqual(await studio.call({ moduleId: "sprintengine.tasks", frame: "sha256-wsl", method: "storage.get" }), {
    ok: true,
    result: { from: "env-ubuntu" },
  });
  release();
  await until(() => desktop.openSockets().length === 0, "the door's socket to close");
  closeDesktopStudios();
});
