/* global __dirname */
// What the app asks the paired desktops as it opens. The shell is run as it
// is, with stand-ins for React, the phone and everything that it draws.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { test } = require("node:test");
const ts = require("typescript");

const { readEach } = require("../../.mobile-test-build/mobile/src/navigation/readEach");
const { watchReturnFromBackground } = require("../../.mobile-test-build/mobile/src/components/appForeground");

const code = ts.transpileModule(fs.readFileSync(path.join(__dirname, "../../App.tsx"), "utf8"), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.React },
}).outputText;

const settled = async () => {
  for (let turn = 0; turn < 5; turn += 1) await new Promise(setImmediate);
};

/** The app opened on a phone with these pairings, drawn again on each change as React would. */
function opened(sessions) {
  let slots = [];
  let at = 0;
  let effects = [];
  const slot = (make) => (slots[at++] ??= make());
  const moved = (held, deps) => !held.deps || !deps || deps.some((dep, index) => !Object.is(dep, held.deps[index]));
  let draw = () => {};
  const React = {
    createElement: (type, props, ...children) => ({ type, props: { ...props, children: children.length > 1 ? children : children[0] } }),
    useState: (first) => {
      const held = slot(() => ({ value: typeof first === "function" ? first() : first }));
      held.set ??= (next) => {
        held.value = typeof next === "function" ? next(held.value) : next;
        draw();
      };
      return [held.value, held.set];
    },
    useRef: (first) => slot(() => ({ current: first })),
    useMemo: (make, deps) => {
      const held = slot(() => ({}));
      if (moved(held, deps)) Object.assign(held, { value: make(), deps });
      return held.value;
    },
    useEffect: (run, deps) => {
      const held = slot(() => ({}));
      if (!moved(held, deps)) return;
      held.deps = deps;
      effects.push(() => {
        held.stop?.();
        held.stop = run();
      });
    },
  };
  const asked = [];
  const modules = {
    react: { ...React, default: React },
    "react-native": {
      AppState: { currentState: "active", addEventListener: () => ({ remove: () => {} }) },
      Linking: { addEventListener: () => ({ remove: () => {} }), getInitialURL: async () => null },
    },
    "./src/navigation/readEach": { readEach },
    "./src/components/appForeground": { watchReturnFromBackground },
    "./src/api/tailnetControlClient": {
      readTailnetIdentity: async ({ baseUrl }) => {
        asked.push(baseUrl);
        return { ok: false };
      },
    },
    "./src/storage/secureTokenStore": {
      createSecureThemePreferenceStore: () => ({}),
      createSecureDeviceNotesStore: () => ({}),
      createSecureSessionListStore: () => ({ getSessionList: async () => ({ sessions, activeDeviceId: null }) }),
    },
    "./src/theme/ThemeProvider": { useTheme: () => ({ isDark: false }), ThemeProvider: "ThemeProvider" },
  };
  const module = { exports: {} };
  const anything = () => new Proxy({}, { get: (_, name) => (name === "__esModule" ? true : () => undefined) });
  vm.runInNewContext(code, { React, module, exports: module.exports, process: { env: {} }, require: (name) => modules[name] ?? anything() });
  const Shell = module.exports.default().type().props.children.props.children[0].type;
  slots = [];
  effects = [];
  draw = () => {
    at = 0;
    Shell();
    const due = effects;
    effects = [];
    for (const run of due) run();
  };
  draw();
  return asked;
}

test("the app asks every paired desktop who it is as it opens, once, and not one that was revoked", async () => {
  const asked = opened([
    { deviceId: "a", baseUrl: "http://mac-mini", deviceToken: "t", status: "active" },
    { deviceId: "b", baseUrl: "http://build-box", deviceToken: "t", status: "active" },
    { deviceId: "c", baseUrl: "http://old", deviceToken: "t", status: "revoked" },
  ]);
  await settled();
  assert.deepEqual(asked, ["http://mac-mini", "http://build-box"]);
});
