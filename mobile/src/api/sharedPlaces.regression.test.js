/* global __dirname */
const assert = require("node:assert/strict");
const path = require("node:path");
const test = require("node:test");

// The shared list of places and introductions, as the phone asks a desktop's
// Studio for them: only on a pairing that is the owner's own.

const buildRoot = path.resolve(__dirname, "../../.mobile-test-build/mobile");
const { askIntroduction, readDesktopPlaces } = require(path.join(buildRoot, "src/api/sharedPlaces.js"));
const { closeDesktopStudios } = require(path.join(buildRoot, "src/api/desktopStudio.js"));
const { fakeDesktopStudio } = require(path.join(buildRoot, "src/__verify__/fakeDesktopStudio.js"));

const shared = {
  lists: [
    {
      addedBy: "env-desk",
      at: 1,
      places: [{ id: "env-linux", kind: "tailnet", name: "linux-server", addedAt: 1, tailnet: "linux-server.example.ts.net:8471" }],
    },
  ],
  records: [],
};
const introduction = {
  endpoint: "linux-server.example.ts.net:8471",
  deviceId: "tnd_linux",
  deviceName: "android-phone",
  deviceToken: "mctn_introduced_example_token",
  scopes: ["machine:operate"],
  placeId: "env-linux",
  machineName: "linux-server",
};

let desktops = 0;
const target = () => ({ baseUrl: `http://mac-mini-places-${++desktops}:4100`, deviceToken: "mctn_example" });

function desk(owner) {
  return fakeDesktopStudio({
    owner,
    environmentId: "env-desk",
    scopes: owner ? ["machine:operate"] : ["conversation:read"],
    answer: (method) =>
      method === "places.list"
        ? shared
        : method === "places.introduce"
          ? introduction
          : { error: { code: "unknown_method", message: "No method." } },
  });
}

test("the owner's own pairing reads the list, with the desktop that answered", async () => {
  const desktop = desk(true);
  const read = await readDesktopPlaces(target(), { fetchImpl: desktop.fetchImpl, WebSocket: desktop.WebSocket });
  assert.deepEqual(read, { environmentId: "env-desk", shared });
  closeDesktopStudios();
});

test("a pairing that is not the owner's is not asked for the list or for an introduction", async () => {
  const desktop = desk(false);
  const options = { fetchImpl: desktop.fetchImpl, WebSocket: desktop.WebSocket };
  assert.equal(await readDesktopPlaces(target(), options), null);
  assert.equal(await askIntroduction(target(), "env-linux", options), null);
  assert.equal(desktop.requests.length, 0);
  closeDesktopStudios();
});

test("an introduction is read for the place that it was asked for, and refused for another", async () => {
  const desktop = desk(true);
  const options = { fetchImpl: desktop.fetchImpl, WebSocket: desktop.WebSocket };
  assert.deepEqual(await askIntroduction(target(), "env-linux", options), introduction);
  assert.equal(await askIntroduction(target(), "env-other", options), null);
  closeDesktopStudios();
});

test("a desktop that did not answer is told apart from one that shares nothing", async () => {
  const desktop = fakeDesktopStudio({
    owner: true,
    environmentId: "env-desk",
    scopes: ["machine:operate"],
    answer: () => ({ error: { code: "internal_error", message: "No." } }),
  });
  await assert.rejects(readDesktopPlaces(target(), { fetchImpl: desktop.fetchImpl, WebSocket: desktop.WebSocket }));
  closeDesktopStudios();
});
