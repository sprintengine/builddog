/* global __dirname */
// What goes to the network when the app comes back to the front. A glance at
// the notification shade makes the app inactive and active again within a
// second, and that must ask nothing; a return from a real spell in the
// background must read as it always did.
//
// The watch itself is tested on its own. Each handler that uses it is then
// transpiled alone, types dropped, and run under a small state and effect
// runner, as `sessionData.regression.test.js` does, with its imports served
// from the test build where they are there and a stand-in where they are not.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { createRequire } = require("node:module");
const { test } = require("node:test");
const ts = require("typescript");

const mobile = path.resolve(__dirname, "../..");
const build = path.join(mobile, ".mobile-test-build/mobile");
const foreground = require(path.join(build, "src/components/appForeground.js"));
const tick = () => new Promise((resolve) => setImmediate(resolve));
const settle = async () => {
  for (let i = 0; i < 20; i++) await tick();
};

/** A stand-in for React Native's `AppState`, moved by the test. */
function fakeAppState(initial = "active") {
  const listeners = new Set();
  return {
    currentState: initial,
    addEventListener(_type, listener) {
      listeners.add(listener);
      return { remove: () => listeners.delete(listener) };
    },
    go(next) {
      this.currentState = next;
      for (const listener of [...listeners]) listener(next);
    },
    listeners,
  };
}

/** Leaves the front in `state` for `awayMs` on `clock`, and comes back. */
function away(appState, clock, awayMs, state = "background") {
  appState.go(state);
  clock.now += awayMs;
  appState.go("active");
}

test("the watch says how long the app was away, from its first state out of front", () => {
  const appState = fakeAppState();
  const clock = { now: 0 };
  const heard = [];
  const stop = foreground.watchForeground(appState, (ms) => heard.push(ms), () => clock.now);
  appState.go("inactive");
  clock.now += 300;
  appState.go("background");
  clock.now += 2_000;
  appState.go("active");
  appState.go("active");
  assert.deepEqual(heard, [2_300], "inactive then background is one spell, and a second active is no return");
  stop();
  away(appState, clock, 60_000);
  assert.deepEqual(heard, [2_300], "nothing once stopped");
  assert.equal(appState.listeners.size, 0);
});

test("an app that is not in front when the watch starts is away from then", () => {
  const appState = fakeAppState("background");
  const clock = { now: 1_000 };
  const heard = [];
  foreground.watchForeground(appState, (ms) => heard.push(ms), () => clock.now);
  clock.now += 4_000;
  appState.go("active");
  assert.deepEqual(heard, [4_000]);
});

test("a return counts only after a real spell in the background", () => {
  const appState = fakeAppState();
  const clock = { now: 0 };
  let returns = 0;
  foreground.watchReturnFromBackground(appState, () => returns++, () => clock.now);
  away(appState, clock, 400, "inactive");
  away(appState, clock, foreground.REAL_BACKGROUND_MS - 1);
  assert.equal(returns, 0, "a glance at the shade, or a spell just short of the threshold");
  away(appState, clock, foreground.REAL_BACKGROUND_MS);
  away(appState, clock, 3_600_000);
  assert.equal(returns, 2);
});

// ---- The handlers -------------------------------------------------------

/** Anything at all: a component, a style, a hook's answer that the test does not read. */
const anything = new Proxy(function () {}, {
  get(_target, key) {
    if (key === "then") return undefined;
    if (key === Symbol.toPrimitive) return () => 0;
    if (key === Symbol.iterator) return function* () {};
    if (key === "length") return 0;
    return anything;
  },
  apply: () => anything,
  construct: () => anything,
});

const noScreenReader = {
  isScreenReaderEnabled: () => Promise.resolve(false),
  addEventListener: () => ({ remove: () => undefined }),
};

/**
 * Loads `file` under a hook runner. `stubs(name)` answers an import the test
 * cares about; the rest come from the test build, or are `anything`.
 */
function load(file, { stubs, appState, clock, globals = {}, exportAlso }) {
  const sourcePath = path.join(mobile, file);
  const compiled = path.join(build, file.replace(/\.tsx?$/u, ".js"));
  const localRequire = createRequire(compiled);
  let source = ts.transpileModule(fs.readFileSync(sourcePath, "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX },
    fileName: sourcePath,
  }).outputText;
  if (exportAlso) source += `\nexports.${exportAlso} = ${exportAlso};\n`;
  const slots = [];
  let effects = [];
  let cursor = 0;
  const react = {
    createContext: () => ({ Provider: "Provider" }),
    useContext: () => anything,
    memo: (component) => component,
    useDeferredValue: (value) => value,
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
      if (!old || !deps || deps.some((value, index) => !Object.is(value, old.deps[index])))
        effects.push(() => {
          old?.cleanup?.();
          slots[i] = { deps, cleanup: callback() };
        });
    },
  };
  const reactNative = new Proxy(
    {},
    { get: (_target, key) => (key === "AppState" ? appState : key === "AccessibilityInfo" ? noScreenReader : anything) },
  );
  const module = { exports: {} };
  vm.runInNewContext(
    source,
    {
      exports: module.exports,
      module,
      process: { env: {} },
      setTimeout,
      clearTimeout,
      ...globals,
      require(name) {
        const stub = stubs?.(name);
        if (stub) return stub;
        if (name === "react") return react;
        if (name === "react/jsx-runtime") return { jsx: () => null, jsxs: () => null, Fragment: "Fragment" };
        if (name === "react-native") return reactNative;
        if (name === "@react-navigation/native")
          return { useFocusEffect: (callback) => react.useEffect(callback, [callback]), useIsFocused: () => true };
        if (name.endsWith("/appForeground")) {
          return {
            ...foreground,
            watchForeground: (source, onForeground) => foreground.watchForeground(source, onForeground, () => clock.now),
            watchReturnFromBackground: (source, onReturn) =>
              foreground.watchReturnFromBackground(source, onReturn, () => clock.now),
          };
        }
        try {
          return localRequire(name);
        } catch {
          return anything;
        }
      },
    },
    { filename: compiled },
  );
  return {
    exports: module.exports,
    render(component, props) {
      cursor = 0;
      component(props);
      const pending = effects;
      effects = [];
      for (const effect of pending) effect();
    },
    unmount() {
      for (const slot of slots) slot?.cleanup?.();
    },
  };
}

test("the desktops' declarations are asked again, and their connections woken, only after a real spell in the background", async () => {
  const appState = fakeAppState();
  const clock = { now: 0 };
  const desktop = {
    deviceId: "d1",
    desktopName: "Desktop",
    baseUrl: "https://mac-mini.example.ts.net",
    deviceToken: "token",
    pairedAt: "2026-01-01T00:00:00.000Z",
  };
  let identityReads = 0;
  let wakes = 0;
  const store = {
    getSessionList: async () => ({ sessions: [desktop], activeDeviceId: "d1" }),
    updateSession: async () => ({ sessions: [desktop], activeDeviceId: "d1" }),
  };
  const app = load("App.tsx", {
    appState,
    clock,
    exportAlso: "AppShell",
    stubs(name) {
      if (name === "react-native")
        return { AppState: appState, Linking: { addEventListener: () => ({ remove() {} }), getInitialURL: async () => null } };
      if (name.endsWith("/storage/secureTokenStore"))
        return {
          createSecureSessionListStore: () => store,
          createSecureDeviceNotesStore: () => store,
          createSecureThemePreferenceStore: () => store,
        };
      if (name.endsWith("/api/tailnetControlClient"))
        return {
          readTailnetIdentity: async () => {
            identityReads++;
            return { ok: false };
          },
          withTailnetScopes: () => null,
        };
      if (name.endsWith("/api/desktopStudio")) return { wakeDesktopStudios: () => wakes++ };
      return null;
    },
  });
  app.render(app.exports.AppShell, {});
  await settle();
  app.render(app.exports.AppShell, {});
  const atStart = identityReads;
  away(appState, clock, 500, "inactive");
  away(appState, clock, 5_000);
  await settle();
  assert.equal(identityReads, atStart, "a glance at the shade, or a few seconds away, asks nothing");
  assert.equal(wakes, 0);
  away(appState, clock, 60_000);
  await settle();
  assert.equal(identityReads, atStart + 1, "a real spell away asks the desktop once");
  assert.equal(wakes, 1, "and wakes the desktops' connections, whichever screen is in front");
});

test("the update check runs only after a real spell in the background", async () => {
  const appState = fakeAppState();
  const clock = { now: 0 };
  let fetches = 0;
  const updates = load("src/features/updates/useAppUpdate.tsx", {
    appState,
    clock,
    globals: {
      Date: class extends Date {
        static now() {
          return clock.now;
        }
      },
      AbortController,
      fetch: async () => {
        fetches++;
        return { ok: false };
      },
    },
    stubs(name) {
      if (name.endsWith("/apkNative")) return { apkUpdater: { installedApp: () => ({ versionCode: 1 }) } };
      if (name.endsWith("/components/Toast")) return { useToast: () => ({ show() {} }) };
      return null;
    },
  });
  updates.render(updates.exports.AppUpdateProvider, { children: null });
  await settle();
  assert.equal(fetches, 1, "checked when the app opens");
  // Past the interval between checks, so only the spell decides.
  clock.now += 60 * 60_000;
  away(appState, clock, 500, "inactive");
  away(appState, clock, 5_000);
  await settle();
  assert.equal(fetches, 1, "a glance at the shade, or a few seconds away, checks nothing");
  away(appState, clock, 60_000);
  await settle();
  assert.equal(fetches, 2, "a real spell away checks once");
});

test("the chat list reads after a real spell away, or after a short one that let a read go by", async (t) => {
  const appState = fakeAppState();
  const clock = { now: 0 };
  const calls = { revalidate: 0, poll: 0 };
  let changed = null;
  const chats = {
    chats: [],
    projects: [],
    projectPlaces: [],
    failures: [],
    stale: [],
    pollAfterChange: async () => {
      calls.poll++;
    },
    followChanges: (onChanged) => {
      changed = onChanged;
      return () => undefined;
    },
    loaded: true,
    refreshing: false,
    refresh: async () => undefined,
    revalidate: async () => {
      calls.revalidate++;
    },
    openedAt: {},
    markChatOpened: () => undefined,
    recentWorkspaces: [],
    streamingDesktops: 1,
    canStart: false,
    chatGrouping: "date",
  };
  const screen = load("src/features/conversations/ConversationsScreen.tsx", {
    appState,
    clock,
    stubs: (name) => {
      if (name === "./ChatsContext") return { useChats: () => chats };
      if (name === "./chatSaidSearch") return { useSaidSearch: () => ({ found: new Map(), searching: false }), saidLineOf: () => null };
      return null;
    },
  });
  const props = { onOpen() {}, onNew() {}, onOpenNotices() {}, onOpenSettings() {}, noticeCount: 0 };
  screen.render(screen.exports.ConversationsScreen, props);
  // Its follower's safety net is a timer of minutes: let go of it even when a check fails.
  t.after(() => screen.unmount());
  await settle();
  const atStart = calls.revalidate;
  assert.equal(atStart, 1, "read when the list comes into view");

  away(appState, clock, 500, "inactive");
  away(appState, clock, 5_000);
  await settle();
  assert.equal(calls.revalidate, atStart, "a glance at the shade, or a few seconds away, reads nothing");

  away(appState, clock, 60_000);
  await settle();
  assert.equal(calls.revalidate, atStart + 1, "a real spell away reads the chats");

  // A desktop says that its list changed while the shade is down: the
  // follower lets that read go by, and the way back reads it.
  appState.go("inactive");
  changed();
  await new Promise((resolve) => setTimeout(resolve, 1_200));
  await settle();
  assert.equal(calls.poll, 0, "no read while out of front");
  clock.now += 2_000;
  appState.go("active");
  await settle();
  assert.equal(calls.revalidate, atStart + 2, "the change heard while away is read on return");
  away(appState, clock, 500, "inactive");
  await settle();
  assert.equal(calls.revalidate, atStart + 2, "and only once");
});

test("a paired desktop's Settings sections are polled only while the app is in front", async () => {
  const appState = fakeAppState();
  const clock = { now: 0 };
  let reads = 0;
  let poll = null;
  const ask = async () => {
    reads++;
    return { ok: true, data: {} };
  };
  const section = load("src/features/settings/useDesktopAnswer.ts", {
    appState,
    clock,
    globals: {
      setInterval: (fn) => {
        poll = fn;
        return 1;
      },
      clearInterval: () => undefined,
    },
    stubs(name) {
      if (name.endsWith("/api/desktopStudio")) return { studioTargetOf: (session) => session };
      return null;
    },
  });
  section.render(({ session }) => section.exports.useDesktopAnswer(session, ask, 10_000), {
    session: { baseUrl: "https://example.ts.net", deviceToken: "token" },
  });
  await settle();
  assert.equal(reads, 1, "read when shown");
  poll();
  await settle();
  assert.equal(reads, 2, "polled while in front");
  appState.go("background");
  poll();
  poll();
  await settle();
  assert.equal(reads, 2, "nothing while out of front");
});
