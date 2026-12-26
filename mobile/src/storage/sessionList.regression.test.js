/* global __dirname */
const assert = require("node:assert/strict");
const path = require("node:path");
const test = require("node:test");

const buildRoot = path.resolve(__dirname, "../../.mobile-test-build/mobile");
const {
  createSessionListStore,
  createThemePreferenceStore,
  readStoredSessionList,
  readStoredIdList,
  readThemePreference,
  upsertSessionIntoList,
} = require(path.join(buildRoot, "src/storage/sessionStore.js"));
const { desktopStatus, orderSessionsForFleet } = require(path.join(buildRoot, "src/features/fleet/fleetLogic.js"));

function makeSession(overrides = {}) {
  return {
    deviceId: "device_1",
    desktopName: "Work desktop",
    baseUrl: "http://mac-mini.tail1234.ts.net:8471",
    deviceToken: "mctn_token",
    pairedAt: "2026-06-11T00:00:00.000Z",
    tailnetScopes: ["workspace:read"],
    ...overrides,
  };
}

function makeAdapter(initial = {}) {
  const items = new Map(Object.entries(initial));
  return {
    items,
    isAvailable: async () => true,
    getItem: async (key) => items.get(key) ?? null,
    setItem: async (key, value) => {
      items.set(key, value);
    },
    deleteItem: async (key) => {
      items.delete(key);
    },
  };
}

test("a pairing survives a relaunch, and a malformed record is dropped rather than misread", async () => {
  const adapter = makeAdapter();
  await createSessionListStore(adapter).upsertSession(makeSession({ tailnetScopes: ["workspace:operate"] }));

  const reloaded = await createSessionListStore(adapter).getSessionList();
  assert.equal(reloaded.schemaVersion, 3);
  assert.deepEqual(reloaded.sessions, [makeSession({ tailnetScopes: ["workspace:operate"] })]);
  assert.ok(adapter.items.has("multicode.mobile.sessions.v3"));

  adapter.items.set(
    "multicode.mobile.sessions.v3",
    JSON.stringify({
      schemaVersion: 3,
      sessions: [makeSession(), makeSession({ deviceId: "d2", deviceToken: "" }), makeSession({ deviceId: "d3", status: "lost" })],
      activeDeviceId: "device_1",
    }),
  );
  const filtered = await createSessionListStore(adapter).getSessionList();
  assert.deepEqual(
    filtered.sessions.map((session) => session.deviceId),
    ["device_1"],
  );
});

test("a desktop paired while another's answer is being saved is kept, and both changes land", async () => {
  const adapter = makeAdapter();
  const store = createSessionListStore(adapter);
  await store.upsertSession(makeSession());
  const second = makeSession({ deviceId: "device_2", baseUrl: "http://build-box.tail1234.ts.net:8471" });

  // The phone opens, re-reads the first desktop's identity, and a second is added meanwhile.
  await Promise.all([store.updateSession(makeSession({ desktopName: "Renamed" })), store.addSession(second)]);

  const { sessions } = await createSessionListStore(adapter).getSessionList();
  assert.deepEqual(sessions.map((session) => [session.deviceId, session.desktopName]), [
    ["device_1", "Renamed"],
    ["device_2", "Work desktop"],
  ]);
});

test("a change that could not be saved does not hold up the next one", async () => {
  const adapter = makeAdapter();
  const store = createSessionListStore(adapter);
  const { setItem } = adapter;
  adapter.setItem = async () => {
    throw new Error("keychain locked");
  };
  await assert.rejects(store.upsertSession(makeSession()), /keychain locked/);
  adapter.setItem = setItem;
  assert.equal((await store.upsertSession(makeSession())).sessions.length, 1);
});

test("pairing additional desktops is additive and selecting/removing keeps others intact", async () => {
  const adapter = makeAdapter();
  const store = createSessionListStore(adapter);

  await store.upsertSession(makeSession());
  const second = makeSession({
    deviceId: "device_2",
    desktopName: "Home desktop",
    baseUrl: "http://build-box.tail1234.ts.net:8471",
  });
  let list = await store.upsertSession(second);
  assert.equal(list.sessions.length, 2);
  assert.equal(list.activeDeviceId, "device_2", "newly paired desktop becomes active");

  list = await store.setActiveSession("device_1");
  assert.equal(list.activeDeviceId, "device_1");

  list = await store.removeSession("device_1");
  assert.equal(list.sessions.length, 1);
  assert.equal(list.sessions[0].deviceId, "device_2");
  assert.equal(list.activeDeviceId, "device_2", "active falls back to a remaining desktop");
});

test("re-pairing the same desktop replaces the stale entry instead of duplicating it", () => {
  const original = makeSession();
  const repaired = makeSession({ deviceId: "device_9", deviceToken: "mctn_new" });

  const sessions = upsertSessionIntoList([original], repaired);
  assert.equal(sessions.length, 1);
  assert.equal(sessions[0].deviceId, "device_9");

  const differentDesktop = makeSession({ deviceId: "device_3", baseUrl: "http://build-box.tail1234.ts.net:8471" });
  assert.equal(upsertSessionIntoList(sessions, differentDesktop).length, 2);
});

test("readStoredSessionList drops malformed entries and falls back to the first pairing", () => {
  const list = readStoredSessionList(
    JSON.stringify({
      schemaVersion: 3,
      sessions: [makeSession(), makeSession({ deviceId: "device_2", status: "stale" }), { nonsense: true }],
      activeDeviceId: "device_missing",
    }),
  );

  assert.equal(list.sessions.length, 2);
  assert.equal(list.sessions[1].status, "stale");
  assert.equal(list.activeDeviceId, "device_1", "unknown active falls back to the first session");
  assert.deepEqual(readStoredSessionList("not json").sessions, []);
});

test("a stored pairing keeps its desktop's environment id, and one no link can carry drops the record", () => {
  const list = readStoredSessionList(
    JSON.stringify({
      schemaVersion: 3,
      sessions: [makeSession({ environmentId: "6f1c2a9e-4b7d-4e2f-9a1b-0c3d5e7f9a1b" }), makeSession({ deviceId: "device_2", environmentId: "env/1" })],
      activeDeviceId: "device_1",
    }),
  );
  assert.equal(list.sessions.length, 1);
  assert.equal(list.sessions[0].environmentId, "6f1c2a9e-4b7d-4e2f-9a1b-0c3d5e7f9a1b");
});

test("fleet ordering puts online desktops first and revoked last", () => {
  const ordered = orderSessionsForFleet([
    makeSession({ deviceId: "d_revoked", status: "revoked", desktopName: "Revoked" }),
    makeSession({ deviceId: "d_online", status: "online", desktopName: "Online" }),
    makeSession({ deviceId: "d_stale", status: "stale", desktopName: "Stale" }),
  ]);
  assert.deepEqual(
    ordered.map((session) => session.deviceId),
    ["d_online", "d_stale", "d_revoked"],
  );
});

test("theme preference reads back only known values and round-trips through the adapter", async () => {
  for (const valid of ["system", "builddog-light", "builddog-dark", "light", "dark"]) {
    assert.equal(readThemePreference(valid), valid);
  }
  // Unknown or absent values must not resolve to a guessed theme; the provider
  // falls back to following the system appearance instead.
  for (const invalid of [null, "", "paper", "Dark", "{}"]) {
    assert.equal(readThemePreference(invalid), null);
  }
  // The light theme was called "herbarium" until 2026-09-01; a phone that pinned
  // it keeps a light theme rather than silently dropping back to system.
  assert.equal(readThemePreference("herbarium"), "light");

  const items = new Map();
  const adapter = {
    isAvailable: async () => true,
    getItem: async (key) => items.get(key) ?? null,
    setItem: async (key, value) => void items.set(key, value),
    deleteItem: async (key) => void items.delete(key),
  };

  const store = createThemePreferenceStore(adapter);
  assert.equal(await store.getPreference(), null);
  await store.savePreference("light");
  assert.equal(items.get("multicode.mobile.theme.v1"), "light");
  assert.equal(await createThemePreferenceStore(adapter).getPreference(), "light");
});

test("theme preference reports a failed write instead of a fake success when storage is unavailable", async () => {
  const adapter = {
    isAvailable: async () => false,
    getItem: async () => assert.fail("must not read unavailable storage"),
    setItem: async () => assert.fail("must not write unavailable storage"),
    deleteItem: async () => assert.fail("must not delete from unavailable storage"),
  };

  const store = createThemePreferenceStore(adapter);
  assert.equal(await store.getPreference(), null);

  // The write must reject: ThemeProvider turns that rejection into the
  // session-only warning in Settings. Resolving here would hide it.
  await assert.rejects(() => store.savePreference("dark"), /Couldn’t save/);

  // ...and the choice still applies for the rest of this session.
  assert.equal(await store.getPreference(), "dark");
});

test("the agent characters switch round-trips beside the theme, and reads unset as never chosen", async () => {
  const items = new Map();
  const adapter = {
    isAvailable: async () => true,
    getItem: async (key) => items.get(key) ?? null,
    setItem: async (key, value) => void items.set(key, value),
    deleteItem: async (key) => void items.delete(key),
  };

  const store = createThemePreferenceStore(adapter);
  // Null, not false: the provider reads "never chosen" as on.
  assert.equal(await store.getAgentCharacters(), null);
  await store.saveAgentCharacters(false);
  assert.equal(items.get("multicode.mobile.agentCharacters.v1"), "off");
  assert.equal(await createThemePreferenceStore(adapter).getAgentCharacters(), false);
  await store.saveAgentCharacters(true);
  assert.equal(await createThemePreferenceStore(adapter).getAgentCharacters(), true);

  items.set("multicode.mobile.agentCharacters.v1", "maybe");
  assert.equal(await createThemePreferenceStore(adapter).getAgentCharacters(), null);

  // Unavailable storage rejects the write but keeps the choice for the session.
  const offline = createThemePreferenceStore({ ...adapter, isAvailable: async () => false });
  await assert.rejects(() => offline.saveAgentCharacters(false), /Couldn’t save/);
  assert.equal(await offline.getAgentCharacters(), false);
});

test("theme preference surfaces a rejected write from the adapter itself", async () => {
  const adapter = {
    isAvailable: async () => true,
    getItem: async () => null,
    setItem: async () => {
      throw new Error("keychain locked");
    },
    deleteItem: async () => undefined,
  };

  const store = createThemePreferenceStore(adapter);
  await assert.rejects(() => store.savePreference("light"), /keychain locked/);
  assert.equal(await store.getPreference(), null, "a failed write leaves nothing durable behind");
});

test("a corrupt stored id list degrades to no ids, never to a crash", () => {
  assert.deepEqual(readStoredIdList(null), []);
  assert.deepEqual(readStoredIdList("{not json"), []);
  assert.deepEqual(readStoredIdList('{"a":1}'), [], "an object is not an id list");
  // Junk entries are dropped; the survivors are kept and deduped.
  assert.deepEqual(readStoredIdList('["/repos/a", 7, "", null, "/repos/a", "/repos/b"]'), [
    "/repos/a",
    "/repos/b",
  ]);
});

test("a desktop's state reads in the words every machine list uses, with its one action", () => {
  const now = Date.parse("2026-06-11T01:00:00.000Z");
  const at = (overrides) => desktopStatus(makeSession(overrides), now);
  assert.deepEqual([at({ status: "online" }).kind, at({ status: "online" }).words], ["ready", "Connected"]);
  const away = at({ status: "offline", lastSeenAt: "2026-06-11T00:56:00.000Z" });
  assert.deepEqual([away.kind, away.words, away.actionLabel], ["offline", "Offline · 4 min", "Try again"]);
  const revoked = at({ status: "revoked" });
  assert.deepEqual([revoked.kind, revoked.tone, revoked.words, revoked.actionLabel], [
    "signed-out",
    "danger",
    "Access removed",
    "Pair again",
  ]);
  assert.equal(at({ status: "stale" }).words, "Session expired");
  // A pairing stored before it had a status is taken as answering.
  assert.equal(at({}).kind, "ready");
});

test("a pairing that the phone was introduced to is kept beside the others, and the desktop in front stays in front", async () => {
  const adapter = makeAdapter();
  const store = createSessionListStore(adapter);
  await store.upsertSession(makeSession());
  const introduced = makeSession({
    deviceId: "device_2",
    desktopName: "linux-server",
    baseUrl: "http://linux-server.tail1234.ts.net:8471",
    environmentId: "env-linux",
    introducedBy: "env-desk",
  });
  const list = await store.addSession(introduced);
  assert.equal(list.activeDeviceId, "device_1");
  // It survives a relaunch with the mark that says who introduced it.
  const reloaded = await createSessionListStore(adapter).getSessionList();
  assert.deepEqual(reloaded.sessions, [makeSession(), introduced]);
});

test("a desktop that the person removed is remembered until the phone pairs with it again by hand", async () => {
  const adapter = makeAdapter();
  const store = createSessionListStore(adapter);
  const environmentId = "6f1c2a9e-4b7d-4e2f-9a1b-0c3d5e7f9a1b";
  const desktop = makeSession({ environmentId });
  await store.upsertSession(desktop);

  // Removed for the owner's forget: nothing is remembered.
  let list = await store.removeSession("device_1");
  assert.equal(list.removedPlaceIds, undefined);

  await store.upsertSession(desktop);
  list = await store.removeSession("device_1", { remember: true });
  assert.deepEqual(list.removedPlaceIds, [environmentId]);
  assert.deepEqual((await createSessionListStore(adapter).getSessionList()).removedPlaceIds, [environmentId]);

  // Paired by hand: the pairing has no environment id until the desktop says it, and then it leaves the list.
  list = await store.upsertSession(makeSession({ deviceId: "device_2" }));
  assert.deepEqual(list.removedPlaceIds, [environmentId]);
  list = await store.updateSession(makeSession({ deviceId: "device_2", environmentId }));
  assert.equal(list.removedPlaceIds, undefined);
});
