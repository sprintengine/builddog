/* global __dirname */
// The chat list's provider under a deterministic state/effect runner (as the
// conversation hook's suite runs its hook), with desktops that count what
// they are asked for: the reads a cold start and a return to the list cost,
// and the device-notes writes the list makes.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { createRequire } = require("node:module");
const { test } = require("node:test");
const compiled = path.resolve(__dirname, "../../../.mobile-test-build/mobile/src/features/conversations/ChatsContext.js");
const localRequire = createRequire(compiled);
const { createDeviceNotesStore } = localRequire("../../storage/sessionStore.js");
const { CHAT_LIST_QUIET_MS, CHAT_LIST_RETRY_MS } = localRequire("./conversationListLogic.js");
const tick = () => new Promise((resolve) => setImmediate(resolve));
const drain = async () => {
  for (let i = 0; i < 50; i++) await tick();
};

const desktop = (deviceId) => ({
  deviceId,
  desktopName: `Desktop ${deviceId}`,
  baseUrl: `https://${deviceId}.example.ts.net`,
  deviceToken: `token-${deviceId}`,
  pairedAt: "2026-01-01T00:00:00.000Z",
  tailnetScopes: ["workspace:read", "conversation:operate"],
});

/** Servers that say their welcome when a case says so, and the phone's own reader of what each offers. */
function studioWelcomes() {
  const said = new Map();
  const listeners = new Set();
  const keyOf = ({ baseUrl, machine }) => `${baseUrl} ${machine ?? ""}`;
  return {
    say(target) {
      said.set(keyOf(target), {
        capabilities: ["conversations", "conversation-sessions", "chat-transfer", "workspaces"],
        conversation: { protocolVersion: 1, minProtocolVersion: 1, capabilities: [] },
        grant: { clientId: "c", name: "phone", owner: true, scopes: ["conversation:read", "conversation:operate", "conversation:create", "workspace:read", "workspace:operate"], ceiling: "bypass" },
      });
      for (const listener of [...listeners]) if (listener.key === keyOf(target)) listener.heard();
    },
    chatOffers(react) {
      const file = path.resolve(path.dirname(compiled), "../../api/chatOffers.js");
      const requireThere = createRequire(file);
      const module = { exports: {} };
      vm.runInNewContext(fs.readFileSync(file, "utf8"), {
        exports: module.exports,
        module,
        require(name) {
          if (name === "react") return react;
          if (!name.endsWith("/desktopStudio")) return requireThere(name);
          return {
            ...requireThere(name),
            desktopWelcome: (target) => said.get(keyOf(target)) ?? null,
            onDesktopWelcome(target, heard) {
              const listener = { key: keyOf(target), heard };
              listeners.add(listener);
              return () => listeners.delete(listener);
            },
          };
        },
      });
      return module.exports;
    },
  };
}

const madeProject = (name, more = {}) => ({
  id: name,
  slug: name,
  name,
  glyph: "cube",
  hue: 45,
  repositories: [],
  createdAt: 1,
  updatedAt: 1,
  sortOrder: 0,
  work: { state: "working", working: 1 },
  ...more,
});

function harness({ chatsPerDesktop = 3, threads = null, welcomes = null } = {}) {
  // `welcomes`, when given, is what `studioWelcomes` made: each server's offers are then read from its own welcome.
  // `threads`, when given, is what every desktop lists, read afresh each time.
  // `fail`, by desktop, is the error its next list reads throw.
  // `containers`, by desktop, is what its container list answers, or an error it throws.
  // `held`, by desktop, is a promise its list waits for before it answers.
  // `listed`, by desktop or by `<desktop>+<machine>`, is what that list answers in place of `threads`.
  // `projects`, by desktop, is what its server keeps, an error that its list throws, or a promise of either.
  const desk = { workspaceIds: ["w"], threads, fail: {}, containers: {}, listed: {}, held: {}, projectKey: "p", projects: {} };
  // The shared list of places, as the session data provider holds it, and the
  // calls made to each machine's own rest.
  const sessionDataContext = { name: "SessionDataContext" };
  const sessionData = { sharedPlaces: null };
  const machineLifecycleCalls = [];
  const toasts = [];
  const slots = [];
  const effects = [];
  let cursor = 0;
  let provided = null;
  const reads = { list: 0, workspaces: 0 };
  const watches = new Set();
  const storage = { reads: 0, writes: 0, values: new Map() };
  const react = {
    createContext: () => ({ Provider: "Provider" }),
    useContext: (context) => (context === sessionDataContext ? sessionData : provided),
    useRef(value) {
      const i = cursor++;
      return (slots[i] ??= { current: value });
    },
    useState(value) {
      const i = cursor++;
      if (!slots[i]) slots[i] = { value: typeof value === "function" ? value() : value };
      return [
        slots[i].value,
        (next) => {
          slots[i].value = typeof next === "function" ? next(slots[i].value) : next;
        },
      ];
    },
    useMemo(factory, deps) {
      const i = cursor++;
      const old = slots[i];
      if (!old || deps.some((value, index) => !Object.is(value, old.deps[index]))) slots[i] = { value: factory(), deps };
      return slots[i].value;
    },
    useCallback(callback, deps) {
      return react.useMemo(() => callback, deps);
    },
    useEffect(callback, deps) {
      const i = cursor++;
      const old = slots[i];
      if (!old || deps.some((value, index) => !Object.is(value, old.deps[index])))
        effects.push(() => {
          old?.cleanup?.();
          slots[i] = { deps, cleanup: callback() };
        });
    },
  };
  const conversationsApi = (deviceId) => ({
    list: async () => {
      reads.list++;
      await tick();
      if (desk.held[deviceId]) await desk.held[deviceId];
      if (desk.fail[deviceId]) throw desk.fail[deviceId];
      if (desk.listed[deviceId]) return desk.listed[deviceId].map((thread) => ({ ...thread }));
      if (desk.threads) return desk.threads.map((thread) => ({ ...thread }));
      return Array.from({ length: chatsPerDesktop }, (_, i) => ({
        workspaceId: desk.workspaceIds[i % desk.workspaceIds.length],
        agentId: `${deviceId}-agent-${i}`,
        phase: "idle",
        title: `chat ${i}`,
      }));
    },
    containerChats: async () => {
      await tick();
      const listed = desk.containers[deviceId] ?? [];
      if (listed instanceof Error) throw listed;
      return listed;
    },
  });
  const workspacesApi = {
    listWorkspaces: async () => {
      reads.workspaces++;
      await tick();
      return {
        ok: true,
        data: desk.workspaceIds.map((workspaceId) => ({ workspaceId, name: workspaceId, projectName: "project", projectKey: desk.projectKey })),
      };
    },
  };
  const module = { exports: {} };
  // The provider's clock, which a case moves on, and the timers it has set.
  let skew = 0;
  const timers = new Map();
  let timerId = 0;
  class SkewedDate extends Date {
    constructor(...args) {
      super(...(args.length ? args : [Date.now() + skew]));
    }
    static now() {
      return Date.now() + skew;
    }
  }
  const later = (ms) => {
    skew += ms;
  };
  const fireTimers = () => {
    const due = [...timers.values()];
    timers.clear();
    for (const run of due) run();
    return due.length;
  };
  vm.runInNewContext(
    fs.readFileSync(compiled, "utf8"),
    {
      exports: module.exports,
      module,
      Date: SkewedDate,
      setTimeout: (run) => {
        timers.set(++timerId, run);
        return timerId;
      },
      clearTimeout: (id) => timers.delete(id),
      require(name) {
        if (name === "react") return react;
        if (name === "react/jsx-runtime")
          return {
            jsx: (_type, props) => {
              provided = props.value;
              return null;
            },
          };
        if (name.endsWith("/desktopConversations"))
          return {
            createDesktopConversationsApi: ({ baseUrl, machine }) =>
              conversationsApi(`${new URL(baseUrl).hostname.split(".")[0]}${machine ? `+${machine}` : ""}`),
            // Each desktop's change feed, as a listener this case can call.
            watchDesktopChatList: ({ baseUrl }, onChanged) => {
              const watch = { deviceId: new URL(baseUrl).hostname.split(".")[0], onChanged };
              watches.add(watch);
              return () => watches.delete(watch);
            },
          };
        // What each desktop's welcome says, read from the case's pairing: its
        // Studio keeps its chats' rest where the case says `chat-lifecycle`.
        if (name.endsWith("/chatOffers")) {
          if (welcomes) return welcomes.chatOffers(react);
          const real = localRequire("../../api/chatOffers.js");
          const offersOf = (target) => {
            const session = props.sessions.find((entry) => entry.baseUrl === target.baseUrl);
            return real.phoneChatOffers({
              capabilities: ["conversations", "conversation-sessions", ...(session?.studioCapabilities ?? [])],
              conversation: { protocolVersion: 1, minProtocolVersion: 1, capabilities: [] },
              grant: { clientId: "c", name: "phone", owner: false, scopes: ["conversation:read", "conversation:operate", ...(session?.studioScopes ?? [])], ceiling: "bypass" },
            });
          };
          return { ...real, chatOffersNow: offersOf, useChatOffersOf: () => offersOf };
        }
        if (name.endsWith("/api/projects"))
          return {
            createProjectsApi: ({ baseUrl, machine }) => {
              const at = `${new URL(baseUrl).hostname.split(".")[0]}${machine ? `+${machine}` : ""}`;
              return {
                list: async () => {
                  await tick();
                  const kept = (await desk.projects[at]) ?? [];
                  if (kept instanceof Error) throw kept;
                  return kept.map((project) => ({ ...project }));
                },
                create: async (choices) => {
                  const project = madeProject(choices.name, { ...choices, sortOrder: -1 });
                  desk.projects[at] = [project, ...(desk.projects[at] ?? [])];
                  return { ok: true, data: project };
                },
                delete: async (id) => {
                  if (desk.refusesDelete) return { ok: false, message: desk.refusesDelete };
                  desk.projects[at] = desk.projects[at].filter((project) => project.id !== id);
                  return { ok: true, data: {} };
                },
                pauseRoutine: async (id, routineId, paused) => {
                  if (desk.refusesDelete) return { ok: false, message: desk.refusesDelete };
                  desk.routines.push([at, id, routineId, paused ? "paused" : "resumed"]);
                  return { ok: true, data: {} };
                },
                deleteRoutine: async (id, routineId) => {
                  desk.routines.push([at, id, routineId, "deleted"]);
                  return { ok: true, data: {} };
                },
              };
            },
          };
        if (name.endsWith("/tailnetWorkspaces")) return { createTailnetWorkspacesApi: () => workspacesApi };
        if (name.endsWith("/SessionDataProvider")) return { SessionDataContext: sessionDataContext };
        // A machine's rest is kept on the machine: its calls are recorded here.
        if (name.endsWith("/chatLifecycle")) {
          const real = localRequire("../../api/chatLifecycle.js");
          return {
            ...real,
            createChatLifecycleApi: (target) =>
              target.machine
                ? {
                    visit: async (workspaceId) => {
                      machineLifecycleCalls.push([target.machine, "visit", workspaceId]);
                      return { ok: true, data: { workspaceId, lastVisitedAt: Date.now() } };
                    },
                  }
                : real.createChatLifecycleApi(target),
          };
        }
        if (name === "react-native") return { Linking: { openURL: async () => undefined } };
        if (name.endsWith("/components/Toast"))
          return {
            useToast: () => ({
              show(toast) {
                toasts.push(toast);
              },
            }),
          };
        return localRequire(name);
      },
    },
    { filename: compiled },
  );
  const notesStore = createDeviceNotesStore({
    isAvailable: async () => true,
    getItem: async (key) => {
      storage.reads++;
      await tick();
      return storage.values.get(key) ?? null;
    },
    setItem: async (key, value) => {
      storage.writes++;
      await tick();
      storage.values.set(key, value);
    },
    deleteItem: async (key) => {
      storage.values.delete(key);
    },
  });
  let props = { sessions: [], activeDeviceId: null, notesStore, children: null };
  const render = (next = {}) => {
    props = { ...props, ...next };
    cursor = 0;
    module.exports.ChatsProvider(props);
    while (effects.length) effects.shift()();
    return provided;
  };
  return { later, fireTimers, render, reads, storage, desk, toasts, watches, sessionData, machineLifecycleCalls, value: () => provided };
}

/**
 * A cold start on a phone paired to two desktops: the provider mounts before
 * the stored pairings are read, they arrive, and the list screen comes into
 * view and refreshes on focus in the same moment.
 */
async function coldStart(options) {
  const h = harness(options);
  h.render();
  await drain();
  const sessions = [desktop("one"), desktop("two")];
  h.render({ sessions, activeDeviceId: "one" });
  void h.value().refresh(); // the list screen's focus
  for (let i = 0; i < 200; i++) {
    await tick();
    h.render();
  }
  return h;
}

test("a cold start reads each desktop's chats and workspaces once", async () => {
  const h = await coldStart();
  if (process.env.MEASURE_CHATS) console.log("cold start reads", JSON.stringify(h.reads));
  assert.equal(h.value().chats.length, 6);
  assert.equal(h.value().loaded, true);
  assert.equal(h.reads.list, 2, "one chat list read per desktop");
  assert.equal(h.reads.workspaces, 2, "one workspace read per desktop");
});

test("coming back to the list reads the chats again, and the workspaces only when a chat names a new one", async () => {
  const h = await coldStart();
  let before = { ...h.reads };
  void h.value().revalidate();
  await drain();
  h.render();
  if (process.env.MEASURE_CHATS)
    console.log("return to the list", JSON.stringify({ list: h.reads.list - before.list, workspaces: h.reads.workspaces - before.workspaces }));
  assert.equal(h.reads.list - before.list, 2, "the chats are always read afresh");
  assert.equal(h.reads.workspaces - before.workspaces, 0, "the workspaces read a moment ago still name them all");

  // A chat in a workspace opened since: that desktop's list is read again.
  h.desk.workspaceIds = ["w", "opened-since"];
  before = { ...h.reads };
  void h.value().revalidate();
  for (let i = 0; i < 50; i++) {
    await tick();
    h.render();
  }
  assert.equal(h.reads.workspaces - before.workspaces, 2);
  assert.ok(h.value().chats.filter((row) => row.thread.workspaceId === "opened-since").every((row) => row.workspaceTitle === "opened-since"));

  // Pull to refresh reads everything afresh.
  before = { ...h.reads };
  void h.value().refresh();
  await drain();
  assert.equal(h.reads.list - before.list, 2);
  assert.equal(h.reads.workspaces - before.workspaces, 2);
});

test("a freshly paired phone records its first sighting of every chat in one write", async () => {
  const h = await coldStart({ chatsPerDesktop: 25 });
  for (let i = 0; i < 200; i++) {
    await tick();
    h.render();
  }
  if (process.env.MEASURE_CHATS) console.log("first sightings", JSON.stringify({ chats: h.value().chats.length, notesWrites: h.storage.writes }));
  const stored = JSON.parse(h.storage.values.get("multicode.mobile.threadsOpened.v1"));
  assert.equal(Object.keys(stored).length, 50, "every chat is stored as seen");
  assert.deepEqual(Object.keys(h.value().openedAt).sort(), Object.keys(stored).sort());
  assert.ok(h.storage.writes <= 2, `${h.storage.writes} writes`);
});

test("until the first read for the stored pairings answers, the list is still loading", async () => {
  const h = harness();
  // Mounted before the keychain has said which desktops are paired.
  h.render();
  await drain();
  h.render({ sessions: [desktop("one")], activeDeviceId: "one" });
  // The read for the pairings is out; nothing has answered.
  assert.equal(h.value().chats.length, 0);
  assert.equal(h.value().loaded, false, "an answer for no desktops is not an answer for these");
  for (let i = 0; i < 50; i++) {
    await tick();
    h.render();
  }
  assert.equal(h.value().loaded, true);
  assert.equal(h.value().chats.length, 3);
});

test("on the first read a desktop's chats show as it answers, not once the slowest one has", async () => {
  const h = harness();
  let answer;
  h.desk.held.two = new Promise((resolve) => (answer = resolve));
  h.render({ sessions: [desktop("one"), desktop("two")], activeDeviceId: "one" });
  await settle(h);
  assert.deepEqual([...new Set(h.value().chats.map((row) => row.deviceId))], ["one"]);
  assert.equal(h.value().loaded, false, "the read is still out, so an empty list would not say that there are no chats");
  answer();
  await settle(h);
  assert.equal(h.value().chats.length, 6);
  assert.equal(h.value().loaded, true);
});

// Mark unread, against a desktop that advertises it. One chat, finished ten
// minutes ago and read on the desktop five minutes ago.
const MIN = 60_000;
const markUnreadDesktop = () => ({
  ...desktop("one"),
  studioCapabilities: ["chat-lifecycle"],
});
const finishedChat = (now, overrides = {}) => ({
  workspaceId: "w",
  agentId: "agent",
  phase: "completed",
  title: "chat",
  updatedAt: now - 10 * MIN,
  createdAt: now - 60 * MIN,
  providerId: "claude-code",
  lastTurnEndedAt: now - 10 * MIN,
  lastVisitedAt: now - 5 * MIN,
  ...overrides,
});
const settle = async (h) => {
  for (let i = 0; i < 100; i++) {
    await tick();
    h.render();
  }
};
async function markUnreadHarness({ markUnread, now = Date.now() }) {
  const h = harness({ threads: [finishedChat(now)] });
  const lifecycle = {
    calls: [],
    settle: async () => ({ ok: false }),
    visit: async (workspaceId) => ({ ok: true, data: { workspaceId, lastVisitedAt: Date.now() } }),
    markUnread: async (workspaceId) => {
      lifecycle.calls.push(workspaceId);
      return markUnread(workspaceId);
    },
  };
  h.render({ sessions: [markUnreadDesktop()], activeDeviceId: "one", lifecycleApiOverride: lifecycle });
  await settle(h);
  return { h, lifecycle, now };
}
const rowState = (h, now) => {
  const { chatRowState, chatOpenedKey } = localRequire("./conversationListLogic.js");
  const [row] = h.value().chats;
  return chatRowState(row.thread, {
    now,
    openedAt: h.value().openedAt[chatOpenedKey(row.deviceId, row.thread.agentId)] ?? null,
    lifecycle: row.lifecycle,
  });
};

test("a chat marked unread from the phone shows unread the moment the desktop answers", async () => {
  const { h, lifecycle, now } = await markUnreadHarness({
    markUnread: async (workspaceId) => ({ ok: true, data: { workspaceId, lastVisitedAt: now - 10 * MIN - 1 } }),
  });
  const [row] = h.value().chats;
  assert.equal(row.canMarkUnread, true);
  // The phone opened it a minute ago, which the desktop's clock alone would not undo.
  h.value().markChatOpened("chat:one:agent");
  h.render();
  assert.equal(rowState(h, Date.now()), "idle");
  const reads = h.reads.list;
  assert.equal(await h.value().markUnreadChat(row), true);
  h.render();
  assert.deepEqual(lifecycle.calls, ["w"]);
  // Before the list is read again: the row is already unread.
  assert.equal(rowState(h, Date.now()), "finished");
  // The desktop now lists the rewound clock; the next read keeps it unread,
  // and this phone's opened stamp is lowered in its notes for a restart.
  h.desk.threads = [finishedChat(now, { lastVisitedAt: now - 10 * MIN - 1 })];
  await settle(h);
  assert.ok(h.reads.list > reads, "the list is read again");
  assert.equal(rowState(h, Date.now()), "finished");
  const stored = JSON.parse(h.storage.values.get("multicode.mobile.threadsOpened.v1"));
  assert.equal(stored["chat:one:agent"], now - 10 * MIN - 1);
  assert.deepEqual(h.toasts, []);
  // Leaving its screen does not read it again; opening it does.
  h.value().markChatOpened("chat:one:agent");
  h.render();
  assert.equal(rowState(h, Date.now()), "finished", "nothing reads it but opening it");
  h.value().visitChat({ deviceId: "one", workspaceId: "w" }, "open", null);
  h.value().markChatOpened("chat:one:agent");
  h.render();
  assert.equal(rowState(h, Date.now()), "idle");
});

test("a refused mark unread leaves the row as it was and says why in a toast", async () => {
  const message = "No agent in this chat has finished anything yet, so there is nothing to mark unread.";
  const { h, now } = await markUnreadHarness({
    markUnread: async () => ({ ok: false, errorCode: "invalid_payload", message }),
  });
  h.value().markChatOpened("chat:one:agent");
  h.render();
  assert.equal(await h.value().markUnreadChat(h.value().chats[0]), false);
  await settle(h);
  assert.equal(rowState(h, Date.now()), "idle");
  assert.equal(h.value().chats[0].thread.lastVisitedAt, now - 5 * MIN);
  assert.equal(h.toasts.length, 1);
  assert.equal(h.toasts[0].tone, "error");
  assert.equal(h.toasts[0].message, message);
  // The refusal released the chat: opening it from the list reads it as before.
  h.value().markChatOpened("chat:one:agent");
  h.render();
  assert.equal(rowState(h, Date.now()), "idle");
});

test("a desktop that keeps no rest offers no Mark unread, and its clock going back is not read as a mark", async () => {
  const now = Date.now();
  const h = harness({ threads: [finishedChat(now)] });
  const session = { ...desktop("one") };
  h.render({ sessions: [session], activeDeviceId: "one", lifecycleApiOverride: { markUnread: async () => assert.fail("not offered") } });
  await settle(h);
  assert.equal(h.value().chats[0].canMarkUnread, false);
  assert.equal(await h.value().markUnreadChat(h.value().chats[0]), false);
  h.value().markChatOpened("chat:one:agent");
  h.render();
  h.desk.threads = [finishedChat(now, { lastVisitedAt: now - 10 * MIN - 1 })];
  void h.value().refresh();
  await settle(h);
  assert.equal(rowState(h, Date.now()), "idle", "the later of the two, as before");
});

test("a mark unread made on the desktop after this phone opened the chat wins; one from before it does not", async () => {
  const now = Date.now();
  const { h } = await markUnreadHarness({ markUnread: async () => assert.fail("not asked"), now });
  // Opened here before the mark.
  h.value().markChatOpened("chat:one:agent");
  h.render();
  assert.equal(rowState(h, Date.now()), "idle");
  // Marked unread on the desktop: the next read lists the clock gone back.
  await new Promise((resolve) => setTimeout(resolve, 2));
  h.desk.threads = [finishedChat(now, { lastVisitedAt: now - 10 * MIN - 1 })];
  void h.value().refresh();
  await settle(h);
  assert.equal(rowState(h, Date.now()), "finished", "the rewind newer than the phone's opening wins");

  // A desktop that lists the mark's time: one older than the phone's own
  // opening leaves the chat read.
  await new Promise((resolve) => setTimeout(resolve, 2));
  h.value().markChatOpened("chat:one:agent");
  h.render();
  assert.equal(rowState(h, Date.now()), "idle");
  h.desk.threads = [finishedChat(now, { lastVisitedAt: now - 10 * MIN - 1, visitRewoundAt: now - 3 * MIN })];
  void h.value().refresh();
  await settle(h);
  assert.equal(rowState(h, Date.now()), "idle", "a rewind older than the phone's opening changes nothing");
  // ...and a newer one, listed, wins.
  h.desk.threads = [finishedChat(now, { lastVisitedAt: now - 10 * MIN - 1, visitRewoundAt: Date.now() + MIN })];
  void h.value().refresh();
  await settle(h);
  assert.equal(rowState(h, Date.now()), "finished");
});

test("a mark unread made on the desktop after this phone's own visit wins, though the listed clock went forward", async () => {
  const now = Date.now();
  // Unread when last listed: read on the desktop twenty minutes ago, finished ten.
  const h = harness({ threads: [finishedChat(now, { lastVisitedAt: now - 20 * MIN })] });
  const lifecycle = {
    settle: async () => ({ ok: false }),
    visit: async (workspaceId) => ({ ok: true, data: { workspaceId, lastVisitedAt: Date.now() } }),
    markUnread: async () => assert.fail("not asked"),
  };
  h.render({ sessions: [markUnreadDesktop()], activeDeviceId: "one", lifecycleApiOverride: lifecycle });
  await settle(h);
  // Opened here: the visit is stamped and answered, so the row reads read.
  h.value().visitChat({ deviceId: "one", workspaceId: "w" }, "open", null);
  h.value().markChatOpened("chat:one:agent");
  await settle(h);
  assert.equal(rowState(h, Date.now()), "idle");
  // Marked unread on the desktop: the clock goes back to just before the
  // finish, which is still later than the twenty minutes ago last listed.
  await new Promise((resolve) => setTimeout(resolve, 2));
  h.desk.threads = [finishedChat(now, { lastVisitedAt: now - 10 * MIN - 1 })];
  void h.value().refresh();
  await settle(h);
  assert.equal(rowState(h, Date.now()), "finished");
});

// Settle and Snooze from the list, with the Undo their toasts offer.
const rowMenuDesktop = () => ({
  ...desktop("one"),
  studioCapabilities: ["chat-lifecycle"],
});
async function lifecycleHarness(now = Date.now()) {
  const h = harness({ threads: [finishedChat(now)] });
  const lifecycle = {
    calls: [],
    settle: async (workspaceId, settled = true) => {
      lifecycle.calls.push(["settle", workspaceId, settled]);
      return { ok: true, data: { workspaceId, settledAt: settled ? Date.now() : null } };
    },
    visit: async (workspaceId) => ({ ok: true, data: { workspaceId, lastVisitedAt: Date.now() } }),
    markUnread: async () => ({ ok: false }),
    snooze: async (workspaceId, until) => {
      lifecycle.calls.push(["snooze", workspaceId, until]);
      if (lifecycle.refuse) return { ok: false, errorCode: "invalid_payload", message: lifecycle.refuse };
      return { ok: true, data: { workspaceId, snoozedUntil: until } };
    },
  };
  h.render({ sessions: [rowMenuDesktop()], activeDeviceId: "one", lifecycleApiOverride: lifecycle });
  await settle(h);
  return { h, lifecycle, now };
}

test("a settle the desktop took says so with Undo, which un-settles the chat and brings its row back", async () => {
  const { h, lifecycle } = await lifecycleHarness();
  const [row] = h.value().chats;
  assert.equal(await h.value().settleChat(row), true);
  h.render();
  assert.equal(h.value().chats.length, 0, "the row goes at once");
  assert.equal(h.toasts.length, 1);
  assert.equal(h.toasts[0].action.label, "Undo");
  assert.ok(h.toasts[0].autoDismissMs <= 5_000, "a short toast");
  h.toasts[0].action.onPress();
  await settle(h);
  assert.deepEqual(lifecycle.calls, [
    ["settle", "w", true],
    ["settle", "w", false],
  ]);
  assert.equal(h.value().chats.length, 1, "the desktop lists it again and nothing here hides it");
});

test("a chat settled or snoozed on a desktop that then leaves a read unanswered stays as the person left it", async () => {
  for (const act of ["settle", "snooze"]) {
    const { h } = await lifecycleHarness();
    const [row] = h.value().chats;
    const until = Date.now() + 60 * MIN;
    h.desk.fail.one = Object.assign(new Error("The desktop did not answer."), { code: "unavailable" });
    assert.equal(await (act === "settle" ? h.value().settleChat(row) : h.value().snoozeChat(row, until)), true);
    await settle(h);
    h.later(CHAT_LIST_RETRY_MS);
    h.fireTimers();
    await settle(h);
    if (act === "settle") assert.equal(h.value().chats.length, 0, "the settled chat does not come back");
    else assert.equal(h.value().chats[0].thread.snoozedUntil, until, "the snoozed chat stays on the shelf");
  }
});

test("a snooze moves the row to the shelf at once, and Undo wakes it; a refusal puts it back and says why", async () => {
  const { h, lifecycle } = await lifecycleHarness();
  const [row] = h.value().chats;
  assert.equal(row.snoozable, true);
  const until = Date.now() + 60 * MIN;
  const asked = h.value().snoozeChat(row, until);
  h.render();
  assert.equal(h.value().chats[0].thread.snoozedUntil, until, "drawn asleep before the desktop answers");
  assert.equal(await asked, true);
  h.render();
  assert.equal(h.toasts.length, 1);
  assert.match(h.toasts[0].title, /^Snoozed/);
  assert.equal(h.toasts[0].action.label, "Undo");
  h.toasts[0].action.onPress();
  await settle(h);
  assert.deepEqual(lifecycle.calls.at(-1), ["snooze", "w", null], "Undo wakes a chat that was awake");
  assert.equal(h.value().chats[0].thread.snoozedUntil, undefined);
  assert.equal(h.toasts.length, 1, "an undo says nothing more");

  lifecycle.refuse = "An agent in this chat is still working. Snooze it once it has finished.";
  assert.equal(await h.value().snoozeChat(h.value().chats[0], until), false);
  h.render();
  assert.equal(h.value().chats[0].thread.snoozedUntil, undefined, "back as listed");
  assert.equal(h.toasts.at(-1).tone, "error");
  assert.equal(h.toasts.at(-1).message, lifecycle.refuse);
});

test("a desktop that keeps no rest offers no Snooze", async () => {
  const h = harness({ threads: [finishedChat(Date.now())] });
  h.render({
    sessions: [{ ...desktop("one") }],
    activeDeviceId: "one",
  });
  await settle(h);
  const [row] = h.value().chats;
  assert.equal(row.snoozable, false);
  assert.equal(await h.value().snoozeChat(row, Date.now() + MIN), false);
});

test("a desktop that does not answer drops out of the list without a word; one that refused this phone keeps its chats", async () => {
  const h = harness({
    threads: [{ workspaceId: "w", agentId: "busy", phase: "running", title: "busy" }],
  });
  h.render({ sessions: [desktop("one"), desktop("two")], activeDeviceId: "one" });
  await settle(h);
  assert.equal(h.value().chats.length, 2);
  assert.equal(h.value().stale.length, 0);

  // Desktop one drops this pairing; desktop two stops answering.
  h.desk.fail.one = Object.assign(new Error("This phone is no longer paired with the desktop."), { code: "unauthorized" });
  h.desk.fail.two = Object.assign(new Error("The desktop did not answer."), { code: "unavailable" });
  await h.value().refresh();
  await settle(h);
  h.later(CHAT_LIST_QUIET_MS);
  await h.value().refresh();
  await settle(h);
  assert.deepEqual(
    JSON.parse(JSON.stringify(h.value().chats.map((row) => row.deviceId))),
    ["one"],
    "the offline desktop's chats leave the list, and the refusing one's stay beside Pair again",
  );
  assert.equal(h.value().chats[0].thread.phase, "idle", "a turn that was running then is not drawn as working now");
  const stale = h.value().stale;
  assert.deepEqual(
    JSON.parse(JSON.stringify(stale.map((entry) => [entry.deviceId, entry.kind]))),
    [["one", "signed-out"]],
    "only the desktop that refused this phone is named",
  );
  assert.ok(stale.every((entry) => typeof entry.since === "number"), "it says when its chats were last listed");

  // Paired again, and answering: the list is current.
  h.desk.fail = {};
  await h.value().refresh();
  await settle(h);
  assert.equal(h.value().stale.length, 0);
  assert.equal(h.value().chats.length, 2);
  assert.equal(h.value().chats[0].thread.phase, "running");
});

test("a desktop too busy to answer for a moment is asked again by itself, and its chats never leave the list", async () => {
  const h = harness({ threads: [{ workspaceId: "w", agentId: "busy", phase: "running", title: "busy" }] });
  h.render({ sessions: [desktop("one")], activeDeviceId: "one" });
  await settle(h);
  assert.equal(h.fireTimers(), 0, "a desktop that answers is not asked again");
  h.desk.fail.one = Object.assign(new Error("The desktop did not answer."), { code: "unavailable" });
  await h.value().refresh();
  await settle(h);
  for (let asked = 0; asked < 3; asked++) {
    assert.equal(h.value().chats.length, 1);
    assert.equal(h.value().chats[0].thread.phase, "running", "its chats stay as they were");
    const before = h.reads.list;
    h.later(CHAT_LIST_RETRY_MS);
    assert.equal(h.fireTimers(), 1);
    await settle(h);
    assert.equal(h.reads.list, before + 1, "it is asked again soon");
  }
  h.desk.fail = {};
  h.later(CHAT_LIST_RETRY_MS);
  h.fireTimers();
  await settle(h);
  assert.equal(h.value().chats.length, 1);
  assert.equal(h.fireTimers(), 0, "answered, it is left alone");
});

test("a desktop's container chats are listed from its own list, and kept when only that read fails", async () => {
  const h = harness({ threads: [{ workspaceId: "w", agentId: "own", phase: "idle", title: "own" }] });
  h.desk.containers.one = [
    {
      environmentId: "env-box",
      place: null,
      stopped: true,
      conversations: [{ workspaceId: "cw", agentId: "boxed", phase: "idle", title: "boxed" }],
      readAt: 1,
    },
  ];
  h.render({ sessions: [desktop("one")], activeDeviceId: "one" });
  await settle(h);
  const ids = () => h.value().chats.map((row) => [row.deviceId, row.thread.agentId]);
  assert.deepEqual(JSON.parse(JSON.stringify(ids())), [
    ["one", "own"],
    ["one#env-box", "boxed"],
  ]);
  const boxed = h.value().chats[1];
  assert.equal(boxed.thread.host.kind, "container");
  assert.equal(boxed.settleable, false);

  // The container list fails alone: its chats stay as they were, and the desktop is not stale.
  h.desk.containers.one = new Error("The desktop did not answer.");
  await h.value().refresh();
  await settle(h);
  assert.deepEqual(JSON.parse(JSON.stringify(ids())), [
    ["one", "own"],
    ["one#env-box", "boxed"],
  ]);
  assert.equal(h.value().stale.length, 0);

  // The whole desktop stops answering: every chat it listed, its container's too, leaves the list.
  h.desk.fail.one = Object.assign(new Error("The desktop did not answer."), { code: "unavailable" });
  await h.value().refresh();
  await settle(h);
  h.later(CHAT_LIST_QUIET_MS);
  await h.value().refresh();
  await settle(h);
  assert.equal(h.value().chats.length, 0);

  // A desktop that lists no container chats any more lists none.
  h.desk.fail = {};
  h.desk.containers.one = [];
  await h.value().refresh();
  await settle(h);
  assert.deepEqual(JSON.parse(JSON.stringify(ids())), [["one", "own"]]);
});

test("a launch whose first read is refused keeps nothing, so the list says only why", async () => {
  const h = harness();
  h.desk.fail.one = Object.assign(new Error("This phone is no longer paired with the desktop."), { code: "unauthorized" });
  h.render({ sessions: [desktop("one")], activeDeviceId: "one" });
  await settle(h);
  assert.equal(h.value().chats.length, 0);
  assert.equal(h.value().stale.length, 1);
  assert.equal(h.value().stale[0].since, null, "no kept chats, so no age to give");
});

test("a launch whose first read gets no answer lists nothing and names no desktop above the list", async () => {
  const h = harness();
  h.desk.fail.one = Object.assign(new Error("The desktop did not answer."), { code: "unavailable" });
  h.render({ sessions: [desktop("one")], activeDeviceId: "one" });
  await settle(h);
  assert.equal(h.value().chats.length, 0);
  assert.equal(h.value().stale.length, 0);
  assert.equal(h.value().failures.length, 1, "the empty list can still say that nothing answered");
});

test("a refusal that is the answer is a current, empty list, as on the desktop", async () => {
  const h = harness();
  h.desk.fail.one = Object.assign(new Error("This pairing may not read chats."), { code: "scope_required" });
  h.render({ sessions: [desktop("one")], activeDeviceId: "one" });
  await settle(h);
  assert.equal(h.value().stale.length, 0);
  assert.equal(h.value().failures.length, 0);
});

test("a poll backs off a failing desktop on its own, and keeps asking the one that answers", async () => {
  const h = harness();
  h.render({ sessions: [desktop("one"), desktop("two")], activeDeviceId: "one" });
  await settle(h);
  h.desk.fail.two = Object.assign(new Error("The desktop did not answer."), { code: "unavailable" });
  await h.value().refresh();
  await settle(h);
  h.later(CHAT_LIST_QUIET_MS);
  await h.value().refresh();
  await settle(h);
  h.later(CHAT_LIST_RETRY_MS);
  const before = h.reads.list;
  await h.value().poll();
  await settle(h);
  assert.equal(h.reads.list, before + 1, "a poll asks the desktop that answers, and not the failing one yet");
  assert.equal(h.value().stale.length, 0, "an offline desktop is not named");
  assert.equal(h.value().chats.length, 3, "and its chats are not listed");
  // A person pulling to refresh asks every desktop.
  await h.value().refresh();
  await settle(h);
  assert.equal(h.reads.list, before + 3);
});

test("a desktop known to have revoked this phone keeps its chats and says so", async () => {
  const h = harness();
  h.render({ sessions: [desktop("one")], activeDeviceId: "one" });
  await settle(h);
  assert.equal(h.value().chats.length, 3);
  // The chat screen learned the desktop revoked this phone.
  h.render({ sessions: [{ ...desktop("one"), status: "revoked" }] });
  await h.value().refresh();
  await settle(h);
  assert.equal(h.value().chats.length, 3, "its chats stay, as last listed");
  assert.equal(h.value().stale.length, 1);
  assert.equal(h.value().stale[0].kind, "signed-out");
});

test("a poll while a poll is out joins it, so a slow desktop cannot make every poll discard the last", async () => {
  const h = harness();
  h.render({ sessions: [desktop("one"), desktop("two")], activeDeviceId: "one" });
  await settle(h);
  const before = h.reads.list;
  const first = h.value().poll();
  const second = h.value().poll();
  assert.equal(second, first, "the second poll is the first one's read");
  await first;
  await settle(h);
  assert.equal(h.reads.list, before + 2, "one read per desktop, not two");
  assert.equal(h.value().chats.length, 6, "and what it read is applied");
  // A person's own asking does not wait on a poll; it asks every desktop.
  const polled = h.value().poll();
  const asked = h.value().refresh();
  assert.notEqual(asked, polled);
  await asked;
  await settle(h);
  assert.equal(h.value().chats.length, 6);
});

test("the list hears every paired desktop say that its chats changed, until it lets go", async () => {
  const h = await coldStart();
  let heard = 0;
  const stop = h.value().followChanges(() => (heard += 1));
  assert.deepEqual([...h.watches].map((watch) => watch.deviceId).sort(), ["one", "two"]);
  for (const watch of h.watches) watch.onChanged();
  assert.equal(heard, 2);
  stop();
  assert.equal(h.watches.size, 0);
});

test("a read for a change waits out a read already under way and reads again, where a poll would join it", async () => {
  const h = await coldStart();
  // A poll joins the read that focus started, which may predate the change.
  let before = h.reads.list;
  void h.value().revalidate();
  await h.value().poll();
  await drain();
  assert.equal(h.reads.list - before, 2, "one read of each desktop");
  // A read for a change heard meanwhile reads once more after it lands.
  before = h.reads.list;
  void h.value().revalidate();
  await h.value().pollAfterChange();
  await drain();
  assert.equal(h.reads.list - before, 4, "the read under way, then one more of each desktop");
});

test("a desktop's machines' chats are listed from each machine under its own id, and one that does not answer drops out alone", async () => {
  const h = harness({ threads: [{ workspaceId: "w", agentId: "own", phase: "idle", title: "own" }] });
  h.desk.listed["one+env-ubuntu"] = [{ workspaceId: "w", agentId: "wsl-chat", phase: "running", title: "in WSL" }];
  h.desk.listed["one+env-box"] = [{ workspaceId: "w", agentId: "box-chat", phase: "idle", title: "on the box" }];
  h.sessionData.sharedPlaces = {
    lists: [
      {
        addedBy: "env-one",
        at: 1,
        places: [
          { id: "env-ubuntu", kind: "wsl", name: "Ubuntu", addedAt: 1, via: "env-one" },
          { id: "env-box", kind: "ssh", name: "build-box", addedAt: 1, ssh: "build-box" },
        ],
      },
    ],
    records: [],
  };
  const owner = {
    ...desktop("one"),
    environmentId: "env-one",
    tailnetScopes: ["workspace:read", "conversation:operate", "machine:operate"],
    studioCapabilities: ["chat-lifecycle"],
  };
  h.render({ sessions: [owner], activeDeviceId: "one" });
  await settle(h);
  const ids = () => JSON.parse(JSON.stringify(h.value().chats.map((row) => [row.deviceId, row.thread.agentId])));
  assert.deepEqual(ids(), [
    ["one", "own"],
    ["one#m:env-ubuntu", "wsl-chat"],
    ["one#m:env-box", "box-chat"],
  ]);
  const wsl = h.value().chats[1];
  assert.deepEqual([wsl.thread.host.kind, wsl.thread.host.label], ["wsl", "Ubuntu"]);
  assert.equal(wsl.environmentId, "env-ubuntu", "a link to the chat names the machine");
  assert.equal(wsl.desktopName, "Desktop one");
  assert.equal(wsl.settleable, true, "the machine keeps its own chats' rest");
  assert.equal(h.value().chats[2].thread.host.kind, "server");
  // The machines are not desktops of their own: New, the empty list and the change feed are the desktop's.
  assert.equal(h.value().desktops.length, 1);
  assert.equal(h.value().streamingDesktops, 1);
  const stop = h.value().followChanges(() => undefined);
  assert.deepEqual([...h.watches].map((watch) => watch.deviceId), ["one"]);
  stop();
  // The machine's projects are read under its chat id.
  assert.ok(h.value().recentWorkspaces("one#m:env-ubuntu"));
  // A visit goes to the machine that keeps the chat.
  h.value().visitChat({ deviceId: "one#m:env-ubuntu", workspaceId: "w" }, "open");
  await settle(h);
  assert.deepEqual(h.machineLifecycleCalls, [["env-ubuntu", "visit", "w"]]);

  // The distribution stops answering, or refuses: its chats leave, the rest stay, and nothing is named.
  for (const code of ["unavailable", "unauthorized"]) {
    h.desk.fail["one+env-ubuntu"] = Object.assign(new Error("No."), { code });
    await h.value().refresh();
    await settle(h);
    if (code === "unavailable") {
      assert.equal(ids().length, 3, "it keeps its chats while it is asked again");
      h.later(CHAT_LIST_QUIET_MS);
      await h.value().refresh();
      await settle(h);
    }
    assert.deepEqual(ids(), [
      ["one", "own"],
      ["one#m:env-box", "box-chat"],
    ]);
    assert.equal(h.value().failures.length, 0);
    assert.equal(h.value().stale.length, 0);
  }

  // The desktop itself refuses this phone: it keeps its own chats, each once, beside the way to pair again.
  h.desk.fail = { one: Object.assign(new Error("No longer paired."), { code: "unauthorized" }) };
  await h.value().refresh();
  await settle(h);
  assert.deepEqual(ids(), [
    ["one", "own"],
    ["one#m:env-ubuntu", "wsl-chat"],
    ["one#m:env-box", "box-chat"],
  ]);
  assert.deepEqual(JSON.parse(JSON.stringify(h.value().stale.map((entry) => entry.deviceId))), ["one"]);

  // A list of places that no longer names the machines lists only the desktop's chats.
  h.desk.fail = {};
  h.sessionData.sharedPlaces = { lists: [], records: [] };
  h.render();
  await settle(h);
  assert.deepEqual(ids(), [["one", "own"]]);
});

test("a chat can continue on a desktop's machine once that machine has said its welcome, under the machine's name", async () => {
  const welcomes = studioWelcomes();
  const h = harness({ threads: [{ workspaceId: "w", agentId: "own", phase: "idle", title: "own" }], welcomes });
  h.desk.projectKey = "repo:github.com/acme/app";
  const owner = { ...desktop("one"), environmentId: "env-one", tailnetScopes: ["workspace:read", "conversation:operate", "machine:operate"] };
  const machineIs = (id, name) => {
    h.sessionData.sharedPlaces = {
      lists: [{ addedBy: "env-one", at: 1, places: [{ id, kind: "wsl", name, addedAt: 1, via: "env-one" }] }],
      records: [],
    };
  };
  const placesFrom = async (deviceId) => (await h.value().transferMachines({ deviceId, workspaceId: "w" })).map((found) => found.place.name).join();
  machineIs("env-ubuntu", "Ubuntu");
  welcomes.say(owner);
  h.render({ sessions: [owner], activeDeviceId: "one" });
  await settle(h);
  assert.equal(await placesFrom("one"), "");
  // The list's read reaches the machine, which says its welcome while the desktop says nothing new.
  welcomes.say({ ...owner, machine: "env-ubuntu" });
  await settle(h);
  assert.equal(await placesFrom("one"), "Ubuntu");
  assert.equal(await placesFrom("one#m:env-ubuntu"), "Desktop one");
  // Another machine in its place is heard as well.
  machineIs("env-debian", "Debian");
  h.render();
  await settle(h);
  welcomes.say({ ...owner, machine: "env-debian" });
  await settle(h);
  assert.equal(await placesFrom("one"), "Debian");
});

test("a machine chat's project and knowledge base are read from its machine, under the chat's id", async () => {
  const h = harness({ threads: [{ workspaceId: "w", agentId: "own", phase: "idle", title: "own" }] });
  h.sessionData.sharedPlaces = {
    lists: [{ addedBy: "env-one", at: 1, places: [{ id: "env-ubuntu", kind: "wsl", name: "Ubuntu", addedAt: 1, via: "env-one" }] }],
    records: [],
  };
  const owner = { ...desktop("one"), environmentId: "env-one", tailnetScopes: ["workspace:read", "conversation:operate", "machine:operate"] };
  h.render({ sessions: [owner], activeDeviceId: "one" });
  await settle(h);
  const api = h.value().apiFor("one#m:env-ubuntu");
  assert.ok(api, "the chat screen gets the machine's workspaces client");
  assert.notEqual(api, h.value().apiFor("one"), "not the desktop's own");
  const before = h.reads.workspaces;
  assert.equal((await api.listWorkspaces()).ok, true);
  assert.equal(h.reads.workspaces, before + 1);
  assert.equal(h.value().apiFor("one#m:env-gone"), null, "a machine that the list does not name has none");
});

// The list's file between launches, as `storage/savedChatList.ts` keeps it.
function savedList(rows = []) {
  const saves = [];
  return { saves, load: async () => rows, save: (read) => saves.push(read) };
}
const savedRow = (deviceId, agentId) => ({
  deviceId,
  desktopName: deviceId,
  projectName: "project",
  thread: { workspaceId: "w", agentId, phase: "idle", title: agentId },
});
const listedIds = (h) => h.value().chats.map((row) => `${row.deviceId}/${row.thread.agentId}`).sort().join(" ");

test("a launch draws the chats the last one left before any desktop answers, and each desktop's answer replaces its own", async () => {
  let answerOne;
  let answerTwo;
  const savedChats = savedList([savedRow("one", "kept"), savedRow("one", "deleted-since"), savedRow("two", "other"), savedRow("gone", "unpaired")]);
  const h = harness();
  h.desk.held = { one: new Promise((resolve) => (answerOne = resolve)), two: new Promise((resolve) => (answerTwo = resolve)) };
  h.desk.listed.one = [{ workspaceId: "w", agentId: "kept", phase: "running", title: "kept" }];
  h.desk.listed.two = [{ workspaceId: "w", agentId: "other", phase: "idle", title: "other" }];
  // The provider mounts before the stored pairings are read.
  h.render({ savedChats });
  await settle(h);
  assert.equal(h.value().chats.length, 0);
  h.render({ sessions: [desktop("one"), desktop("two")], activeDeviceId: "one" });
  await settle(h);
  assert.equal(listedIds(h), "one/deleted-since one/kept two/other", "no desktop has answered, and an unpaired one's chat is not drawn");
  assert.equal(savedChats.saves.length, 0, "a launch that heard nothing does not write over the file");

  answerOne();
  await settle(h);
  assert.equal(listedIds(h), "one/kept two/other", "a chat deleted since goes as its desktop answers, and the other's stay");
  assert.equal(h.value().chats.find((row) => row.deviceId === "one").thread.phase, "running");
  answerTwo();
  await settle(h);
  assert.equal(listedIds(h), "one/kept two/other");
  assert.deepEqual([...savedChats.saves.at(-1)()], [...h.value().chats], "the list as drawn is kept for the next launch");
});

test("the last launch's chats stay while a silent desktop is asked again, then leave as any silent desktop's do", async () => {
  const savedChats = savedList([savedRow("one", "saved"), savedRow("one#m:env-ubuntu", "in-wsl")]);
  const h = harness();
  h.desk.fail.one = Object.assign(new Error("The desktop did not answer."), { code: "unavailable" });
  h.render({ savedChats, sessions: [desktop("one")], activeDeviceId: "one" });
  await settle(h);
  assert.equal(listedIds(h), "one#m:env-ubuntu/in-wsl one/saved");
  h.later(CHAT_LIST_RETRY_MS);
  assert.equal(h.fireTimers(), 1, "it is asked again by itself");
  await settle(h);
  assert.equal(listedIds(h), "one#m:env-ubuntu/in-wsl one/saved");
  h.later(CHAT_LIST_QUIET_MS);
  await h.value().refresh();
  await settle(h);
  assert.equal(h.value().chats.length, 0);
  assert.equal(savedChats.saves.length, 0, "a phone with no connection keeps what it has for the next launch");
});

test("the last launch's chats on a desktop's machine stay until the phone knows its machines", async () => {
  const savedChats = savedList([savedRow("one#m:env-ubuntu", "in-wsl"), savedRow("one#m:env-removed", "removed")]);
  const h = harness({ threads: [{ workspaceId: "w", agentId: "own", phase: "idle", title: "own" }] });
  h.desk.listed["one+env-ubuntu"] = [{ workspaceId: "w", agentId: "in-wsl", phase: "idle", title: "in WSL" }];
  const owner = {
    ...desktop("one"),
    environmentId: "env-one",
    tailnetScopes: ["workspace:read", "conversation:operate", "machine:operate"],
  };
  h.render({ savedChats, sessions: [owner], activeDeviceId: "one" });
  await settle(h);
  assert.equal(listedIds(h), "one#m:env-removed/removed one#m:env-ubuntu/in-wsl one/own", "the desktop answered; its machines are not known yet");
  h.sessionData.sharedPlaces = {
    lists: [{ addedBy: "env-one", at: 1, places: [{ id: "env-ubuntu", kind: "wsl", name: "Ubuntu", addedAt: 1, via: "env-one" }] }],
    records: [],
  };
  h.render();
  await settle(h);
  assert.equal(listedIds(h), "one#m:env-ubuntu/in-wsl one/own");
});

test("a silent desktop whose saved chats are all on its machines keeps them while it is asked again", async () => {
  const h = harness();
  h.desk.fail.one = Object.assign(new Error("The desktop did not answer."), { code: "unavailable" });
  h.render({ savedChats: savedList([savedRow("one#m:env-ubuntu", "in-wsl")]), sessions: [desktop("one")], activeDeviceId: "one" });
  await settle(h);
  assert.equal(listedIds(h), "one#m:env-ubuntu/in-wsl");
});

test("unpairing the last desktop takes its chats out of the saved list", async () => {
  const savedChats = savedList([savedRow("one", "saved")]);
  const h = harness();
  h.render({ savedChats, sessions: [desktop("one")], activeDeviceId: "one" });
  await settle(h);
  h.render({ sessions: [], activeDeviceId: null });
  await settle(h);
  assert.equal(h.value().chats.length, 0);
  assert.equal(savedChats.saves.at(-1)().length, 0);
});

test("unpairing one of two desktops takes its chats and projects out of the saved lists, though the other is silent", async () => {
  const project = (id, deviceId) => ({ ...madeProject(id), deviceId, machineName: deviceId, machineMark: null, lastKnown: true });
  const savedChats = savedList([savedRow("one", "own"), savedRow("one#m:env-ubuntu", "in-wsl"), savedRow("two", "other")]);
  const savedProjects = savedList([project("shop", "one"), project("atlas", "two")]);
  const h = harness();
  for (const id of ["one", "two"]) h.desk.fail[id] = Object.assign(new Error("The desktop did not answer."), { code: "unavailable" });
  h.render({ savedChats, savedProjects, sessions: [keeper("one"), keeper("two")], activeDeviceId: "one" });
  await settle(h);
  assert.equal(savedChats.saves.length + savedProjects.saves.length, 0);
  h.render({ sessions: [keeper("two")], activeDeviceId: "two" });
  // What is written is read as the timer fires, whether or not the list has been drawn again by then.
  assert.deepEqual([...(savedChats.saves.at(-1)?.() ?? [])].map((row) => row.deviceId), ["two"]);
  assert.deepEqual([...(savedProjects.saves.at(-1)?.() ?? [])].map((each) => each.id), ["atlas"]);
  await settle(h);
  assert.deepEqual([...savedChats.saves.at(-1)()].map((row) => row.deviceId), ["two"], "and the other desktop's chats stay for the next launch");
});

const keeper = (deviceId) => ({ ...desktop(deviceId), studioCapabilities: ["projects", "conversation-create"], studioScopes: ["conversation:create", "workspaces:read", "workspaces:operate"] });
const titlesOf = (h) => h.value().chats.map((row) => row.thread.title);
const projectsOf = (h) => h.value().projects.map((project) => `${project.machineName}/${project.name}${project.lastKnown ? " (old)" : ""}`);

test("every desktop's projects are one list, in the person's order, and one that keeps none is not asked", async () => {
  const h = harness();
  h.desk.projects = { one: [madeProject("shop", { sortOrder: 2 })], two: [madeProject("atlas", { sortOrder: 1 })], old: new Error("never asked") };
  h.render({ sessions: [keeper("one"), keeper("two"), desktop("old")], activeDeviceId: "one" });
  await settle(h);
  assert.deepEqual(projectsOf(h), ["Desktop two/atlas", "Desktop one/shop"]);
});

test("a desktop's projects go with its chats, and a read of them alone that fails keeps them", async () => {
  const h = harness();
  h.desk.projects = { one: [madeProject("shop")], two: [madeProject("atlas", { sortOrder: 1 })] };
  h.render({ sessions: [keeper("one"), keeper("two")], activeDeviceId: "one" });
  await settle(h);
  h.desk.projects.one = new Error("busy");
  void h.value().refresh();
  await settle(h);
  assert.deepEqual(projectsOf(h), ["Desktop one/shop", "Desktop two/atlas"], "its chats were listed, so its projects stay");
  h.render({ sessions: [{ ...keeper("one"), status: "revoked" }, keeper("two")] });
  await settle(h);
  assert.deepEqual(projectsOf(h), ["Desktop one/shop (old)", "Desktop two/atlas"], "one that refused this phone claims no live work");
  h.render({ sessions: [keeper("two")] });
  await settle(h);
  assert.deepEqual(projectsOf(h), ["Desktop two/atlas"], "one that was unpaired takes its projects with it");
});

test("a launch draws the projects the last one left until their desktop answers", async () => {
  let answer;
  const saved = { ...madeProject("shop"), deviceId: "one", machineName: "Desktop one", machineMark: null, lastKnown: true };
  const savedProjects = savedList([saved, { ...saved, id: "gone", deviceId: "unpaired" }]);
  const h = harness();
  h.desk.held.one = new Promise((resolve) => (answer = resolve));
  h.desk.projects.one = [madeProject("atlas")];
  h.render({ savedProjects, sessions: [keeper("one")], activeDeviceId: "one" });
  await settle(h);
  assert.deepEqual(projectsOf(h), ["Desktop one/shop (old)"]);
  answer();
  await settle(h);
  assert.deepEqual(projectsOf(h), ["Desktop one/atlas"]);
  assert.deepEqual([...savedProjects.saves.at(-1)()], [...h.value().projects]);
});

test("a desktop's chats are listed while it is still being asked for its projects, on a launch and after it", async () => {
  const h = harness({ threads: [{ workspaceId: "w", agentId: "a", title: "first" }] });
  let answer;
  h.desk.projects.one = new Promise((resolve) => (answer = resolve));
  h.render({ sessions: [keeper("one")], activeDeviceId: "one" });
  await settle(h);
  assert.deepEqual(titlesOf(h), ["first"]);
  answer([madeProject("shop")]);
  await settle(h);
  assert.deepEqual(projectsOf(h), ["Desktop one/shop"]);
  h.desk.projects.one = new Promise(() => undefined);
  h.desk.listed.one = [{ workspaceId: "w", agentId: "a", title: "renamed" }, { workspaceId: "w", agentId: "b", title: "new" }];
  void h.value().refresh();
  await settle(h);
  assert.deepEqual(titlesOf(h), ["renamed", "new"]);
  assert.deepEqual(projectsOf(h), ["Desktop one/shop"], "those last listed stay meanwhile");
});

test("a chat that may be a project's thread is not listed as a chat of its own while that project is being read", async () => {
  const elsewhere = { environmentId: "env-two", chatId: "t", agentId: "thread" };
  const shop = madeProject("shop", { chatId: "main", agentId: "main", threadsElsewhere: [elsewhere] });
  const h = harness();
  const [one, two] = [keeper("one"), { ...keeper("two"), environmentId: "env-two" }];
  let answer;
  h.desk.projects.one = new Promise((resolve) => (answer = resolve));
  h.desk.listed.one = [{ workspaceId: "w", agentId: "a", title: "chat" }];
  let listTwo;
  h.desk.held.two = new Promise((resolve) => (listTwo = resolve));
  h.desk.listed.two = [{ workspaceId: "t", agentId: "thread", title: "thread" }];
  h.render({ sessions: [one, two], activeDeviceId: "one" });
  await settle(h);
  assert.deepEqual(titlesOf(h), ["chat"]);
  listTwo();
  await settle(h);
  assert.deepEqual(titlesOf(h), ["chat"], "what could be a thread of the other desktop's project waits for it");
  answer([shop]);
  await settle(h);
  const found = h.value().chats.find((row) => row.thread.title === "thread");
  assert.equal(found.threadOf.name, "shop");

  // A thread started since, on a later read: the same, and a project list that fails lets the chat show.
  let fail;
  h.desk.projects.one = new Promise((resolve) => (fail = resolve));
  h.desk.listed.two = [...h.desk.listed.two, { workspaceId: "n", agentId: "n", title: "new" }];
  void h.value().refresh();
  await settle(h);
  assert.deepEqual(titlesOf(h).sort(), ["chat", "thread"]);
  fail(new Error("busy"));
  await settle(h);
  assert.deepEqual(titlesOf(h).sort(), ["chat", "new", "thread"]);
  assert.equal(h.value().chats.find((row) => row.thread.title === "thread").threadOf.name, "shop");
});

test("a project's routine is paused and deleted on the server that keeps the project", async () => {
  const h = harness();
  h.desk.routines = [];
  const routine = (id) => ({ id, title: id, pausedAt: null });
  h.desk.projects.one = [madeProject("shop", { routines: [routine("prs"), routine("deps")] })];
  h.render({ sessions: [keeper("one")], activeDeviceId: "one" });
  await settle(h);
  const shop = () => h.value().projects[0];
  h.desk.refusesDelete = "That routine no longer exists.";
  assert.equal((await h.value().pauseProjectRoutine(shop(), "prs", true)).ok, false);
  h.render();
  assert.equal(shop().routines[0].pausedAt, null, "a refusal changes nothing");
  h.desk.refusesDelete = "";
  await h.value().pauseProjectRoutine(shop(), "prs", true);
  h.render();
  assert.equal(typeof shop().routines[0].pausedAt, "number", "it shows at once");
  await h.value().deleteProjectRoutine(shop(), "deps");
  assert.deepEqual(h.desk.routines, [
    ["one", shop().id, "prs", "paused"],
    ["one", shop().id, "deps", "deleted"],
  ]);
});

test("a project made or deleted here shows at once, and a refusal changes nothing", async () => {
  const h = harness();
  h.desk.projects.one = [madeProject("shop")];
  h.render({ sessions: [keeper("one")], activeDeviceId: "one" });
  await settle(h);
  const made = await h.value().createProject("one", { name: "atlas", glyph: "book", hue: 205, repositories: [] });
  h.render();
  assert.equal(made.data.deviceId, "one", "it can be opened where it was made");
  assert.deepEqual(projectsOf(h), ["Desktop one/atlas", "Desktop one/shop"]);
  h.desk.refusesDelete = "Its chat is still starting.";
  const refused = await h.value().deleteProject(h.value().projects[1]);
  h.render();
  assert.equal(refused.message, "Its chat is still starting.");
  assert.equal(h.value().projects.length, 2);
  h.desk.refusesDelete = "";
  await h.value().deleteProject(h.value().projects[1]);
  h.render();
  assert.deepEqual(projectsOf(h), ["Desktop one/atlas"]);
  await settle(h);
  assert.deepEqual(projectsOf(h), ["Desktop one/atlas"], "and the read after it says the same");
});

/** The refusal of a desktop that speaks `version` of the protocol, as the client raises it. */
const versionRefusal = (version) => {
  const { StudioError } = require(path.resolve(__dirname, "../../../.mobile-test-build/packages/client-runtime/src/public.js"));
  return new StudioError("unsupported_protocol_version", "", undefined, undefined, { protocolVersion: version, minProtocolVersion: version });
};
const kinds = (h) => JSON.parse(JSON.stringify(h.value().stale.map((entry) => [entry.deviceId, entry.kind])));

test("a desktop on another version keeps its chats, and the list says which side to update", async () => {
  const h = harness({ threads: [{ workspaceId: "w", agentId: "busy", phase: "running", title: "busy" }] });
  h.render({ sessions: [desktop("one"), desktop("two"), desktop("three")], activeDeviceId: "one" });
  await settle(h);
  h.desk.fail.one = versionRefusal(1);
  h.desk.fail.two = versionRefusal(99);
  await h.value().refresh();
  await settle(h);
  assert.deepEqual(kinds(h), [["one", "update-desktop"], ["two", "update-phone"]], "said at once");
  h.later(CHAT_LIST_QUIET_MS * 3);
  await h.value().refresh();
  await settle(h);
  assert.deepEqual(h.value().chats.map((row) => [row.deviceId, row.thread.phase]).sort().join(" "), "one,idle three,running two,idle");
  assert.equal(h.value().failures.length, 0, "neither is out of reach");

  h.desk.fail = {};
  await h.value().refresh();
  await settle(h);
  assert.deepEqual(kinds(h), []);
  assert.ok(h.value().chats.every((row) => row.thread.phase === "running"));
});

test("a launch whose only desktop is on another version keeps the saved chats, its machines' too, and says why", async () => {
  const savedChats = savedList([savedRow("one", "saved"), savedRow("one#m:env-ubuntu", "in-wsl")]);
  const h = harness();
  h.desk.fail.one = versionRefusal(1);
  h.render({ savedChats, sessions: [desktop("one")], activeDeviceId: "one" });
  await settle(h);
  h.later(CHAT_LIST_QUIET_MS * 3);
  await h.value().refresh();
  await settle(h);
  assert.equal(listedIds(h), "one#m:env-ubuntu/in-wsl one/saved");
  assert.deepEqual(kinds(h), [["one", "update-desktop"]]);

  // With nothing saved either, the line stands alone and nothing says that the desktop is out of reach.
  const bare = harness();
  bare.desk.fail.one = versionRefusal(99);
  bare.render({ sessions: [desktop("one")], activeDeviceId: "one" });
  await settle(bare);
  assert.equal(bare.value().chats.length, 0);
  assert.deepEqual(kinds(bare), [["one", "update-phone"]]);
  assert.equal(bare.value().failures.length, 0);
});

test("a desktop that is back after a failed read of the places brings its machines' chats up to date", async () => {
  const h = harness({ threads: [{ workspaceId: "w", agentId: "own", phase: "idle", title: "own" }] });
  const owner = { ...desktop("one"), environmentId: "env-one", tailnetScopes: ["workspace:read", "conversation:operate", "machine:operate"] };
  h.desk.listed["one+env-ubuntu"] = [{ workspaceId: "w", agentId: "in-wsl", phase: "running", title: "Renamed since" }];
  h.desk.fail.one = Object.assign(new Error("The desktop did not answer."), { code: "unavailable" });
  // The pass at launch found nothing; the provider runs another when it is told that the desktop answered.
  const told = [];
  h.sessionData.desktopAnswered = (deviceId) => {
    told.push(deviceId);
    h.sessionData.sharedPlaces = {
      lists: [{ addedBy: "env-one", at: 1, places: [{ id: "env-ubuntu", kind: "wsl", name: "Ubuntu", addedAt: 1, via: "env-one" }] }],
      records: [],
    };
  };
  h.render({ savedChats: savedList([savedRow("one#m:env-ubuntu", "in-wsl")]), sessions: [owner], activeDeviceId: "one" });
  await settle(h);
  assert.deepEqual(told, [], "a desktop that fails has not answered");

  h.desk.fail = {};
  await h.value().refresh();
  await settle(h);
  assert.ok(told.length > 0 && told.every((id) => id === "one"), "only the desktop itself, never its machine");
  const row = h.value().chats.find((each) => each.deviceId === "one#m:env-ubuntu");
  assert.deepEqual([row.thread.title, row.thread.phase], ["Renamed since", "running"]);
});
