/* global __dirname */
const assert = require("node:assert/strict");
const path = require("node:path");
const { test } = require("node:test");

// The doors of a paired desktop's WSL distributions and SSH machines: which
// machines the shared list of places names for each desktop, the target that
// the desktop carries a door's calls to, the key that keeps one server's door
// apart from another's of the same id, and the name that a machine's door
// wears.

const buildRoot = path.resolve(__dirname, "../../../.mobile-test-build/mobile");
const { doorMachinesOf, doorOriginKey, doorOriginsOf, doorTargetOf, doorTitleOf } = require(
  path.join(buildRoot, "src/features/doors/machineDoors.js"),
);
const { runPlacesPass } = require(path.join(buildRoot, "src/features/settings/phonePlaces.js"));

const desk = {
  deviceId: "device-desk",
  desktopName: "mac-mini",
  baseUrl: "http://mac-mini.example.ts.net:8471",
  deviceToken: "mctn_desk",
  pairedAt: "2026-12-01T00:00:00.000Z",
  tailnetScopes: ["machine:operate"],
  environmentId: "env-desk",
};
const ubuntu = { id: "env-ubuntu", kind: "wsl", name: "Ubuntu", addedAt: 1, via: "env-desk" };
const box = { id: "env-box", kind: "ssh", name: "build-box", addedAt: 1, ssh: "build-box" };
const linux = { id: "env-linux", kind: "tailnet", name: "linux-server", addedAt: 1, tailnet: "linux-server.example.ts.net:8471" };
const container = { id: "env-container", kind: "container", name: "Container", addedAt: 1, via: "env-desk" };
// Another desktop's WSL distribution and SSH machine, which only that desktop carries a device to.
const otherWsl = { id: "env-other-wsl", kind: "wsl", name: "Debian", addedAt: 1, via: "env-other" };
const otherBox = { id: "env-other-box", kind: "ssh", name: "gpu-box", addedAt: 1, ssh: "gpu-box" };
const shared = {
  lists: [
    { addedBy: "env-desk", at: 1, places: [ubuntu, box, linux, container] },
    { addedBy: "env-other", at: 1, places: [otherWsl, otherBox] },
  ],
  records: [],
};

test("a desktop's machines are its WSL distributions by `via` and its SSH machines by `addedBy`, by name", () => {
  assert.deepEqual(doorMachinesOf(shared, desk), [
    { environmentId: "env-ubuntu", name: "Ubuntu" },
    { environmentId: "env-box", name: "build-box" },
  ]);
  assert.deepEqual(doorMachinesOf(shared, { ...desk, deviceId: "device-other", environmentId: "env-other" }), [
    { environmentId: "env-other-wsl", name: "Debian" },
    { environmentId: "env-other-box", name: "gpu-box" },
  ]);
});

test("the machines are read from the list that a places pass reads through an owner's pairing", async () => {
  const pass = await runPlacesPass([desk], {
    read: async () => ({ environmentId: "env-desk", shared: { lists: [shared.lists[0]], records: [] } }),
    introduce: async () => null,
    answeredAs: async () => undefined,
    now: () => "2026-12-13T00:00:00.000Z",
  });
  assert.deepEqual(
    doorMachinesOf(pass.shared, desk).map((machine) => machine.environmentId),
    ["env-ubuntu", "env-box"],
  );
});

test("no machine doors for a guest's pairing, a desktop with no environment id yet, a revoked pairing or no list", () => {
  assert.deepEqual(doorMachinesOf(shared, { ...desk, tailnetScopes: ["conversation:read", "conversation:operate"] }), []);
  assert.deepEqual(doorMachinesOf(shared, { ...desk, environmentId: undefined }), []);
  assert.deepEqual(doorMachinesOf(shared, { ...desk, status: "revoked" }), []);
  assert.deepEqual(doorMachinesOf(shared, { ...desk, container: "env-container" }), []);
  assert.deepEqual(doorMachinesOf(null, desk), []);
});

test("a machine that the owner forgot has no doors", () => {
  const forgot = { ...shared, records: [{ kind: "forget", id: "env-ubuntu", at: 2 }] };
  assert.deepEqual(doorMachinesOf(forgot, desk), [{ environmentId: "env-box", name: "build-box" }]);
});

test("each desktop's own doors come first, then each of its machines'", () => {
  const guest = { ...desk, deviceId: "device-guest", tailnetScopes: ["conversation:read"], environmentId: "env-guest" };
  assert.deepEqual(
    doorOriginsOf([desk, guest], shared).map((origin) => [origin.session.deviceId, origin.machine?.name ?? null]),
    [
      ["device-desk", null],
      ["device-desk", "Ubuntu"],
      ["device-desk", "build-box"],
      ["device-guest", null],
    ],
  );
});

test("a machine's door is drawn through the desktop's pairing, carried to the machine, never to a container", () => {
  const machine = { environmentId: "env-ubuntu", name: "Ubuntu" };
  assert.deepEqual(doorTargetOf({ session: desk, machine }), {
    baseUrl: desk.baseUrl,
    deviceToken: desk.deviceToken,
    machine: "env-ubuntu",
  });
  assert.deepEqual(doorTargetOf({ session: { ...desk, container: "env-container" }, machine: null }), {
    baseUrl: desk.baseUrl,
    deviceToken: desk.deviceToken,
  });
});

test("the desktop's door and a machine's door of the same extension are kept apart, and the machine's is named for it", () => {
  const machine = { environmentId: "env-ubuntu", name: "Ubuntu" };
  const own = doorOriginKey({ session: desk, machine: null });
  const wsl = doorOriginKey({ session: desk, machine });
  assert.equal(own, "device-desk");
  assert.notEqual(wsl, own);
  assert.notEqual(wsl, doorOriginKey({ session: desk, machine: { environmentId: "env-box", name: "build-box" } }));
  assert.equal(doorTitleOf("Tasks", machine), "Tasks on Ubuntu");
  assert.equal(doorTitleOf("Tasks", null), "Tasks");
});
