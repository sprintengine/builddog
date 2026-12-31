/* global __dirname */
const assert = require("node:assert/strict");
const path = require("node:path");
const test = require("node:test");

// The phone's side of the shared list: it merges what each owner's desktop
// shares, asks an introduction for a tailnet machine that it has no pairing
// with, keeps the pairing only when the machine answers as the one asked for,
// and says of an SSH machine that it opens through the desktop that added it
// when the phone is the owner's own there, and that it cannot open it
// otherwise.

const buildRoot = path.resolve(__dirname, "../../../.mobile-test-build/mobile");
const { createPlacesRunner, forgottenSessions, phonePlaceViews, runPlacesPass } = require(path.join(buildRoot, "src/features/settings/phonePlaces.js"));
const { placeSentence } = require(path.join(buildRoot, "../src/shared/place-states.js"));

const desk = {
  deviceId: "device-desk",
  desktopName: "mac-mini",
  baseUrl: "http://mac-mini.example.ts.net:8471",
  deviceToken: "mctn_desk",
  pairedAt: "2026-12-01T00:00:00.000Z",
  tailnetScopes: ["machine:operate"],
  environmentId: "env-desk",
};
const linux = { id: "env-linux", kind: "tailnet", name: "linux-server", addedAt: 1, tailnet: "linux-server.example.ts.net:8471" };
const box = { id: "env-box", kind: "ssh", name: "build-box", addedAt: 1, ssh: "build-box" };
const shared = { lists: [{ addedBy: "env-desk", at: 1, places: [linux, box] }], records: [] };
const introduction = {
  endpoint: "linux-server.example.ts.net:8471",
  deviceId: "tnd_linux",
  deviceName: "android-phone",
  deviceToken: "mctn_introduced_example_token",
  scopes: ["machine:operate"],
  placeId: "env-linux",
  machineName: "linux-server",
};

function io(overrides = {}) {
  const asked = [];
  return {
    asked,
    read: async () => ({ environmentId: "env-desk", shared }),
    introduce: async (session, placeId) => {
      asked.push([session.deviceId, placeId]);
      return introduction;
    },
    answeredAs: async () => "env-linux",
    now: () => "2026-12-13T00:00:00.000Z",
    ...overrides,
  };
}

test("a tailnet machine that a desktop listed is introduced through it, and kept as a pairing of the phone's own", async () => {
  const pass = io();
  const result = await runPlacesPass([desk], pass);
  assert.deepEqual(result.shared, shared);
  assert.deepEqual(pass.asked, [["device-desk", "env-linux"]]);
  assert.deepEqual(result.introduced, [
    {
      deviceId: "tnd_linux",
      desktopName: "linux-server",
      baseUrl: "http://linux-server.example.ts.net:8471",
      deviceToken: "mctn_introduced_example_token",
      pairedAt: "2026-12-13T00:00:00.000Z",
      lastSeenAt: "2026-12-13T00:00:00.000Z",
      status: "online",
      tailnetScopes: ["machine:operate"],
      environmentId: "env-linux",
      introducedBy: "env-desk",
    },
  ]);
});

test("a machine that answers as another BuildDog is not kept, and one that is away for now is", async () => {
  assert.deepEqual((await runPlacesPass([desk], io({ answeredAs: async () => "env-other" }))).introduced, []);
  assert.equal((await runPlacesPass([desk], io({ answeredAs: async () => undefined }))).introduced.length, 1);
});

test("nothing is asked through a pairing that is not the owner's, or that was itself an introduction", async () => {
  for (const session of [
    { ...desk, tailnetScopes: ["conversation:read"] },
    { ...desk, introducedBy: "env-laptop" },
  ]) {
    const pass = io();
    const result = await runPlacesPass([session], pass);
    assert.deepEqual(pass.asked, []);
    assert.deepEqual(result.introduced, []);
  }
});

test("a machine that the phone holds a pairing with, a revoked one too, is not introduced again", async () => {
  for (const held of [
    { ...desk, deviceId: "device-old", baseUrl: "http://linux-server.example.ts.net:8471", environmentId: undefined },
    { ...desk, deviceId: "device-old", baseUrl: "http://elsewhere:1", environmentId: "env-linux", status: "revoked" },
  ]) {
    const pass = io();
    await runPlacesPass([desk, held], pass);
    assert.deepEqual(pass.asked, []);
  }
});

test("the list says of an SSH machine that it opens through the desktop that added it, and of a tailnet machine that it is being introduced", () => {
  const views = phonePlaceViews(shared, [desk]);
  const sentences = Object.fromEntries(views.map((view) => [view.place.name, placeSentence(view)]));
  assert.deepEqual(sentences, {
    "build-box": "mac-mini added it. It opens through mac-mini.",
    "linux-server": "mac-mini added it. BuildDog is pairing this device with it.",
  });
  // A phone that is less than the owner's own on that desktop is not carried there, and has no SSH of its own.
  const guest = phonePlaceViews(shared, [{ ...desk, tailnetScopes: ["conversation:read"] }]);
  assert.equal(
    placeSentence(guest.find((view) => view.place.id === "env-box")),
    "mac-mini added it, but this device can't open SSH machines.",
  );
  // Once introduced, the machine is one of the phone's desktops.
  const known = phonePlaceViews(shared, [desk, { ...desk, deviceId: "tnd_linux", environmentId: "env-linux" }]);
  assert.deepEqual(known.find((view) => view.place.id === "env-linux").here, { kind: "known" });
});

test("a desktop paired by hand, which has no environment id yet, is asked through with the id that it answers", async () => {
  const byHand = { ...desk, environmentId: undefined };
  const pass = io();
  const result = await runPlacesPass([byHand], pass);
  assert.deepEqual(pass.asked, [["device-desk", "env-linux"]]);
  assert.equal(result.introduced[0].introducedBy, "env-desk");
  assert.deepEqual(result.identified, [{ deviceId: "device-desk", environmentId: "env-desk" }]);
});

test("one pass runs at a time, and a refresh during it introduces nothing twice", async () => {
  let release;
  const gate = new Promise((resolve) => (release = resolve));
  const pass = io({
    read: async () => {
      await gate;
      return { environmentId: "env-desk", shared };
    },
  });
  const kept = [];
  // The caller's list never catches up here, as when the second run starts before the phone re-renders.
  const runner = createPlacesRunner({ sessions: () => [desk], io: pass, keep: async (result) => void kept.push(result) });
  const first = runner.run();
  const second = runner.run();
  release();
  await Promise.all([first, second]);
  assert.deepEqual(pass.asked, [["device-desk", "env-linux"]]);
  assert.equal(kept.length, 2);
  assert.equal(kept[0].introduced.length, 1);
  assert.deepEqual(kept[1].introduced, []);
});

test("a pairing with a place that the owner forgot later goes, and one made after the forget stays", () => {
  const forgetAt = Date.parse("2026-12-05T00:00:00.000Z");
  const withForget = { ...shared, records: [{ kind: "forget", id: "env-desk", at: forgetAt, by: "env-laptop" }] };
  assert.deepEqual(
    forgottenSessions(withForget, [desk]).map((session) => session.deviceId),
    ["device-desk"],
  );
  const pairedAgain = { ...desk, pairedAt: "2026-12-06T00:00:00.000Z" };
  assert.deepEqual(forgottenSessions(withForget, [pairedAgain]), []);
  assert.deepEqual(forgottenSessions(shared, [desk]), []);
});

test("a desktop that the person removed on the phone is not introduced again while another desktop lists it", async () => {
  const pass = io();
  const result = await runPlacesPass([desk], pass, ["env-linux"]);
  assert.deepEqual(pass.asked, []);
  assert.deepEqual(result.introduced, []);

  const runnerIo = io();
  const runner = createPlacesRunner({ sessions: () => [desk], removed: () => ["env-linux"], io: runnerIo, keep: async () => {} });
  await runner.run();
  assert.deepEqual(runnerIo.asked, []);
});

test("a desktop that did not answer a pass is asked again once it answers, and one that shares nothing is not", async () => {
  let away = true;
  let clock = 0;
  let reads = 0;
  const kept = [];
  const runner = createPlacesRunner({
    sessions: () => [desk],
    clock: () => clock,
    io: io({
      introduce: async () => null,
      read: async () => {
        reads += 1;
        if (away) throw new Error("The desktop did not answer.");
        return { environmentId: "env-desk", shared };
      },
    }),
    keep: async (result) => void kept.push(result.shared.lists.length),
  });
  await runner.run();
  assert.deepEqual([reads, kept], [1, [0]]);

  // Its chats were read: the desktop is back, and so is what it shares.
  away = false;
  await runner.answered("device-desk");
  assert.deepEqual([reads, kept], [2, [0, 1]]);
  await runner.answered("device-desk");
  assert.equal(reads, 2, "a desktop that has answered the pass is not asked with every read of its chats");

  // One that keeps failing this read is asked at most once a minute.
  away = true;
  await runner.run();
  clock += 30_000;
  await runner.answered("device-desk");
  assert.equal(reads, 3);
  clock += 30_000;
  await runner.answered("device-desk");
  assert.equal(reads, 4);

  let asked = 0;
  const none = createPlacesRunner({ sessions: () => [desk], io: io({ read: async () => ((asked += 1), null) }), keep: async () => {} });
  await none.run();
  await none.answered("device-desk");
  assert.equal(asked, 1);
});
