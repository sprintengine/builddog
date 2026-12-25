/* global __dirname */
const assert = require("node:assert/strict");
const path = require("node:path");
const { test } = require("node:test");

// The doors of a paired desktop's WSL distributions and SSH machines: which
// machines the shared list of places names for each desktop, the target that
// the desktop carries a door's calls to, the key that keeps one server's door
// apart from another's of the same id, the name that a machine's frame door
// wears, and the one list of doors that the phone shows, with each surface
// door merged from every origin of the owner's that has it.

const buildRoot = path.resolve(__dirname, "../../../.mobile-test-build/mobile");
const {
  chatMachinesOf,
  doorChatDeviceId,
  doorEntriesOf,
  doorEntryTitle,
  doorMachinesOf,
  doorOriginKey,
  doorOriginName,
  doorOriginsOf,
  doorTargetOf,
  doorTitleOf,
  doorToOpenOf,
  joinsDoors,
} = require(
  path.join(buildRoot, "src/features/doors/machineDoors.js"),
);
const { chatSessionOf } = require(path.join(buildRoot, "src/features/conversations/containerChats.js"));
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

test("a desktop's chats are read from its WSL distributions, its SSH machines and the containers that it made by hand", () => {
  // Containers that this desktop made, on one of its SSH machines and on a
  // machine paired over the tailnet, and one that another desktop made on
  // this desktop's SSH machine: each is the desktop's that made it.
  const onBox = { id: "env-on-box", kind: "container", name: "Box container", addedAt: 1, via: "env-box" };
  const onLinux = { id: "env-on-linux", kind: "container", name: "Linux container", addedAt: 1, via: "env-linux" };
  const elsewhere = { id: "env-elsewhere", kind: "container", name: "Other container", addedAt: 1, via: "env-box" };
  const withContainers = {
    lists: [
      { addedBy: "env-desk", at: 1, places: [ubuntu, box, linux, container, onBox, onLinux] },
      { addedBy: "env-other", at: 1, places: [otherWsl, otherBox, elsewhere] },
    ],
    records: [],
  };
  assert.deepEqual(chatMachinesOf(withContainers, desk), [
    { environmentId: "env-on-box", name: "Box container", kind: "container" },
    { environmentId: "env-container", name: "Container", kind: "container" },
    { environmentId: "env-on-linux", name: "Linux container", kind: "container" },
    { environmentId: "env-ubuntu", name: "Ubuntu", kind: "wsl" },
    { environmentId: "env-box", name: "build-box", kind: "ssh" },
  ]);
  assert.deepEqual(
    chatMachinesOf(withContainers, { ...desk, deviceId: "device-other", environmentId: "env-other" }).map(
      (machine) => machine.environmentId,
    ),
    ["env-other-wsl", "env-elsewhere", "env-other-box"],
    "the other desktop's container is its own, though it runs on this desktop's SSH machine",
  );
  // The doors leave the containers out, as the desktop's window does.
  assert.deepEqual(
    doorMachinesOf(withContainers, desk).map((machine) => machine.environmentId),
    ["env-ubuntu", "env-box"],
  );
  // A guest's pairing, and a session already pointed at a machine or a container, reach none.
  assert.deepEqual(chatMachinesOf(withContainers, { ...desk, tailnetScopes: ["conversation:read"] }), []);
  assert.deepEqual(chatMachinesOf(withContainers, { ...desk, machine: "env-ubuntu" }), []);
  assert.deepEqual(chatMachinesOf(withContainers, { ...desk, container: "env-chat" }), []);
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

// A door as one origin lists it, in the order of its extension.json.
const phoneDoor = (extensionId, extensionName, doorId, title, { surface = true, merge = null, joinsFrames = false } = {}) => ({
  key: `${extensionId}\n${doorId}`,
  extensionId,
  doorId,
  title,
  extensionName,
  sidebar: true,
  surface,
  railIcon: false,
  revision: "r1",
  merge,
  joinsFrames,
});
const tasks = (merge = { lists: ["/lanes/*"] }) => phoneDoor("sprintengine.board", "Sprint Engine", "tasks", "Tasks", { merge });
const canvas = phoneDoor("sprintengine.canvas", "Canvas", "boards", "Canvas", { surface: false });

test("a surface door is one entry, with its own title, drawn from every origin of the owner's that has it", () => {
  const ubuntu = { session: desk, machine: { environmentId: "env-ubuntu", name: "Ubuntu" } };
  const box = { session: desk, machine: { environmentId: "env-box", name: "build-box" } };
  const air = { ...desk, deviceId: "device-air", desktopName: "dev-macbook-air", environmentId: "env-air" };
  const own = { session: desk, machine: null };
  const entries = doorEntriesOf([
    { origin: own, doors: [tasks()] },
    // The machine leads with a declaration of its own: the entry keeps the first origin's.
    { origin: ubuntu, doors: [tasks({ sum: ["/count"] })] },
    { origin: box, doors: [] },
    { origin: { session: air, machine: null }, doors: [tasks()] },
  ]);
  assert.equal(entries.length, 1);
  const [entry] = entries;
  assert.equal(entry.key, "sprintengine.board\ntasks");
  assert.equal(entry.merged, true);
  assert.deepEqual(entry.door.merge, { lists: ["/lanes/*"] });
  assert.deepEqual(entry.origins.map(doorOriginName), ["mac-mini", "Ubuntu", "dev-macbook-air"]);
  assert.equal(doorEntryTitle(entry), "Tasks");
  // It is opened by its extension and door alone.
  assert.deepEqual(doorToOpenOf(entry), { extensionId: "sprintengine.board", doorId: "tasks", title: "Tasks" });
});

test("the door that only a machine has is still one entry with its own title, and the glyph is read from that machine", () => {
  const ubuntu = { session: desk, machine: { environmentId: "env-ubuntu", name: "Ubuntu" } };
  const [entry] = doorEntriesOf([
    { origin: { session: desk, machine: null }, doors: [] },
    { origin: ubuntu, doors: [tasks()] },
  ]);
  assert.equal(doorEntryTitle(entry), "Tasks");
  assert.equal(entry.origins[0], ubuntu);
});

test("a frame door stays one entry for each origin, named for its machine and opened on it", () => {
  const ubuntu = { session: desk, machine: { environmentId: "env-ubuntu", name: "Ubuntu" } };
  const entries = doorEntriesOf([
    { origin: { session: desk, machine: null }, doors: [canvas] },
    { origin: ubuntu, doors: [canvas] },
  ]);
  assert.deepEqual(entries.map(doorEntryTitle), ["Canvas", "Canvas on Ubuntu"]);
  assert.deepEqual(
    entries.map((entry) => entry.merged),
    [false, false],
  );
  assert.deepEqual(doorToOpenOf(entries[1]), {
    extensionId: "sprintengine.canvas",
    doorId: "boards",
    title: "Canvas on Ubuntu",
    deviceId: "device-desk",
    machine: { environmentId: "env-ubuntu", name: "Ubuntu" },
  });
  assert.deepEqual(doorToOpenOf(entries[0]), {
    extensionId: "sprintengine.canvas",
    doorId: "boards",
    title: "Canvas",
    deviceId: "device-desk",
  });
});

test("a frame door whose worker sets its list is one entry of the owner's machines, and a guest's stays apart", () => {
  const joined = phoneDoor("sprintengine.canvas", "Canvas", "boards", "Canvas", { surface: false, joinsFrames: true });
  const air = { ...desk, deviceId: "device-air", desktopName: "dev-macbook-air", environmentId: "env-air" };
  const guest = { ...desk, deviceId: "device-guest", desktopName: "build-box", tailnetScopes: ["conversation:read"] };
  const entries = doorEntriesOf([
    { origin: { session: desk, machine: null }, doors: [joined] },
    { origin: { session: air, machine: null }, doors: [joined] },
    { origin: { session: guest, machine: null }, doors: [joined] },
  ]);
  assert.deepEqual(
    entries.map((entry) => [entry.merged, doorEntryTitle(entry), entry.origins.map(doorOriginName)]),
    [
      [true, "Canvas", ["mac-mini", "dev-macbook-air"]],
      [false, "Canvas", ["build-box"]],
    ],
  );
  assert.deepEqual(doorToOpenOf(entries[0]), { extensionId: "sprintengine.canvas", doorId: "boards", title: "Canvas" });
});

test("a surface door of a desktop that is not the owner's own stays apart from the owner's", () => {
  const guest = { ...desk, deviceId: "device-guest", desktopName: "build-box", tailnetScopes: ["conversation:read"] };
  assert.equal(joinsDoors(guest), false);
  assert.equal(joinsDoors(desk), true);
  assert.equal(joinsDoors({ ...desk, container: "env-container" }), false);
  assert.equal(joinsDoors({ ...desk, status: "revoked" }), false);
  const entries = doorEntriesOf([
    { origin: { session: desk, machine: null }, doors: [tasks()] },
    { origin: { session: guest, machine: null }, doors: [tasks()] },
  ]);
  assert.deepEqual(
    entries.map((entry) => [entry.merged, entry.origins.map((origin) => origin.session.deviceId)]),
    [
      [true, ["device-desk"]],
      [false, ["device-guest"]],
    ],
  );
  assert.equal(doorToOpenOf(entries[1]).deviceId, "device-guest");
});

test("the entries are in the rail's order: by extension name, then install key, then the door's place, then origin", () => {
  const ubuntu = { session: desk, machine: { environmentId: "env-ubuntu", name: "Ubuntu" } };
  const help = phoneDoor("sprintengine.board", "Sprint Engine", "help", "Help");
  const notes = phoneDoor("zeta.notes", "Notes", "notes", "Notes");
  const entries = doorEntriesOf([
    { origin: { session: desk, machine: null }, doors: [canvas, tasks(), help] },
    // The machine lists only the second door, and the notes extension that the desktop does not have.
    { origin: ubuntu, doors: [canvas, notes, help] },
  ]);
  assert.deepEqual(entries.map(doorEntryTitle), ["Canvas", "Canvas on Ubuntu", "Notes", "Tasks", "Help"]);
});

test("a chat that a machine's door names opens on that machine, and the desktop's own on the desktop", () => {
  const reached = (machine) => chatSessionOf([desk], doorChatDeviceId({ session: desk, machine }));
  assert.equal(reached(null), desk);
  const there = reached({ environmentId: ubuntu.id, name: ubuntu.name });
  assert.equal(there.machine, ubuntu.id);
  assert.equal(there.baseUrl, desk.baseUrl);
});
