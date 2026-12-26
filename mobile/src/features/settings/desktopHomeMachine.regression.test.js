/* global __dirname */
const assert = require("node:assert/strict");
const Module = require("node:module");
const path = require("node:path");
const { test } = require("node:test");

// The home machine's card under a paired desktop, drawn whole: the real card,
// rows, sheet and switch over a small stand-in for React and React Native, so
// a test reads the words on the screen and presses what a person presses.

const buildRoot = path.resolve(__dirname, "../../../.mobile-test-build/mobile/src");

// ── The stand-in renderer ───────────────────────────────────────────────────

let slots = null;
let cursor = 0;
let effects = [];
const sameDeps = (a, b) => a && b && a.length === b.length && a.every((value, i) => Object.is(value, b[i]));
const react = {
  useState(initial) {
    const own = slots;
    const i = cursor++;
    own[i] ??= { value: typeof initial === "function" ? initial() : initial };
    return [own[i].value, (next) => (own[i].value = typeof next === "function" ? next(own[i].value) : next)];
  },
  useCallback(value, deps) {
    const i = cursor++;
    if (!slots[i] || !sameDeps(slots[i].deps, deps)) slots[i] = { value, deps };
    return slots[i].value;
  },
  useEffect(run, deps) {
    const own = slots;
    const i = cursor++;
    if (own[i] && sameDeps(own[i].deps, deps)) return;
    effects.push(() => {
      own[i]?.cleanup?.();
      own[i] = { deps, cleanup: run() };
    });
  },
  createContext: (value) => ({ Provider: "Fragment", value }),
  useContext: (context) => context.value,
  isValidElement: (value) => Boolean(value && value.type),
  Children: { toArray: (children) => [children].flat(Infinity).filter((c) => c !== null && c !== undefined && c !== false) },
};
const jsx = (type, props, key = null) => ({ type, props, key });
const native = {
  AppState: { currentState: "active" },
  Keyboard: { dismiss() {} },
  StyleSheet: { create: (styles) => styles, absoluteFillObject: {}, hairlineWidth: 1 },
  ...Object.fromEntries(["Modal", "Pressable", "ScrollView", "Text", "View"].map((name) => [name, name])),
};
const styles = new Proxy({}, { get: () => new Proxy({}, { get: () => ({}) }) });

let api = {};
const stubs = {
  react,
  "react/jsx-runtime": { jsx, jsxs: jsx, Fragment: "Fragment" },
  "react-native": native,
  "../../api/desktopReads": {
    readDesktopHomeMachine: (...args) => api.read(...args),
    chooseHomeMachine: (...args) => api.choose(...args),
    setDesktopTakesPart: (...args) => api.setTakesPart(...args),
  },
  "../../api/desktopStudio": { studioTargetOf: ({ baseUrl, deviceToken }) => ({ baseUrl, deviceToken }) },
};
const stubFor = (name) => {
  if (Object.hasOwn(stubs, name)) return stubs[name];
  if (name.endsWith("/ThemeProvider")) return { useThemedStyles: () => styles, useTheme: () => ({ colors: {} }) };
  if (name.endsWith("/FocusRing")) return { FocusRing: () => null, useFocusRing: () => ({ focused: false, focusProps: {} }) };
  if (name.endsWith("/KeyboardRoom")) return { KeyboardRoom: "View", useFootInset: () => 0 };
  // The sheet's own motion and drag have their own tests; here it is the card's Modal, open or not.
  if (name.endsWith("/BottomSheet"))
    return {
      useInSheet: () => false,
      BottomSheet: ({ visible, title, onClose, onBack, children }) =>
        jsx("Modal", { visible, onRequestClose: onBack ?? onClose, children: [jsx("Text", { children: title }, "title"), children] }),
    };
  if (name.endsWith("/WorkingMark")) return { WorkingMark: () => null };
  if (name.endsWith("/motion")) return { useReducedMotion: () => true };
  if (name.endsWith("/glyphs")) return { CheckIcon: () => null, ChevronIcon: () => null, iconSize: {} };
  if (name.endsWith("/Popout")) return { useInPopout: () => false };
  return null;
};
const load = Module._load;
Module._load = function (name, parent, isMain) {
  const ours = parent?.filename?.startsWith(buildRoot);
  return (ours && stubFor(name)) || load.call(this, name, parent, isMain);
};
const { DesktopHomeMachine } = require(path.join(buildRoot, "features/settings/DesktopHomeMachine.js"));
Module._load = load;

const settle = () => new Promise((resolve) => setImmediate(resolve));

/** Draw the card, and read it and press it as it stands after every change. */
async function draw(t, state, over = {}) {
  const asked = [];
  let now = state;
  const calls = over.calls ?? {};
  api = {
    read: async () => ({ ok: true, data: over.answer !== undefined ? over.answer : { state: now, canChange: over.canChange ?? true } }),
    choose: async (_target, environmentId) => {
      asked.push(["choose", environmentId]);
      if (calls.choose) return calls.choose;
      const picked = now.candidates.find((each) => each.environmentId === environmentId);
      now = { ...now, home: { environmentId, name: picked.name, chosenAt: 2, here: Boolean(picked.here) } };
      return { ok: true, data: now };
    },
    setTakesPart: async (_target, takesPart) => {
      asked.push(["setTakesPart", takesPart]);
      if (calls.setTakesPart) return calls.setTakesPart;
      now = { ...now, takesPart };
      return { ok: true, data: now };
    },
  };
  const instances = new Map();
  let nodes = [];
  const walk = (node, at) => {
    if (node === null || node === undefined || typeof node === "boolean") return;
    if (Array.isArray(node)) return node.forEach((child, i) => walk(child, `${at}/${child?.key ?? i}`));
    if (typeof node !== "object") return void nodes.push({ text: String(node) });
    if (typeof node.type === "function") {
      const key = `${at}:${node.type.name}`;
      if (!instances.has(key)) instances.set(key, []);
      slots = instances.get(key);
      cursor = 0;
      return walk(node.type(node.props), key);
    }
    if (node.type === "Modal" && !node.props.visible) return;
    nodes.push(node);
    walk(node.props.children, `${at}/${node.type}`);
  };
  const render = async () => {
    // Twice over: what an effect or an answer changed is drawn on the next pass.
    for (let pass = 0; pass < 3; pass++) {
      nodes = [];
      effects = [];
      walk(jsx(DesktopHomeMachine, { session: { baseUrl: "http://build-box:4100", deviceToken: "t", desktopName: "build-box" } }), "");
      for (const run of effects) run();
      await settle();
    }
  };
  t.after(() => {
    for (const each of instances.values()) for (const slot of each) slot?.cleanup?.();
  });
  await render();
  const controls = () => nodes.filter((node) => node.type === "Pressable");
  const find = (label) => controls().find((node) => node.props.accessibilityLabel === label);
  return {
    asked,
    // What the card says under its heading, which every state has.
    words: () => {
      const [heading, ...said] = nodes.filter((node) => "text" in node).map((node) => node.text);
      if (heading !== undefined) assert.equal(heading, "Shared settings");
      return said;
    },
    labels: () => controls().map((node) => node.props.accessibilityLabel),
    find,
    sheet: () => nodes.find((node) => node.type === "Modal"),
    async press(label) {
      assert.ok(find(label), `nothing to press says "${label}"`);
      find(label).props.onPress();
      await render();
    },
    async back() {
      nodes.find((node) => node.type === "Modal").props.onRequestClose();
      await render();
    },
  };
}

// ── The states ──────────────────────────────────────────────────────────────

const HERE = { environmentId: "env-build-box", name: "build-box", here: true };
const MINI = { environmentId: "env-mac-mini", name: "mac-mini" };
const KEEP = "Keep this computer’s own settings";
const HOME_ROW = "mac-mini is your home machine";
const state = (over = {}) => ({
  home: { environmentId: MINI.environmentId, name: "mac-mini", chosenAt: 1, here: false },
  takesPart: true,
  upToDate: true,
  waiting: [],
  lastSyncedAt: 1,
  candidates: [HERE, MINI],
  ...over,
});
const waits = (over) => state({ upToDate: false, waiting: [{ count: 0, items: [], ...over }] });
const items = (...names) => names.map((name) => ({ id: `preference/${name}`, name }));

test("a desktop that is up to date says so under the home machine's name", async (t) => {
  const card = await draw(t, state());
  assert.deepEqual(card.words(), [HOME_ROW, "build-box is up to date", KEEP]);
});

test("a desktop that has not finished a sync says that it is not up to date yet", async (t) => {
  const card = await draw(t, state({ upToDate: false, lastSyncedAt: null }));
  assert.deepEqual(card.words(), [HOME_ROW, "build-box isn’t up to date yet", KEEP]);
});

test("the home machine goes by the name it has now", async (t) => {
  const card = await draw(t, state({ candidates: [HERE, { ...MINI, name: "studio-mini" }] }));
  assert.equal(card.words()[0], "studio-mini is your home machine");
});

test("the home machine itself is not offered its own settings", async (t) => {
  const card = await draw(t, state({ home: { environmentId: HERE.environmentId, name: "build-box", chosenAt: 1, here: true } }));
  assert.deepEqual(card.words(), ["build-box is your home machine"]);
  assert.equal(card.find(KEEP), undefined);
});

for (const [name, waiting, title, detail] of [
  ["away with nothing changed", { reason: "away" }, "build-box can’t reach mac-mini", "Turn on mac-mini and check that Tailscale is connected on both."],
  [
    "away with changes",
    { reason: "away", count: 5, items: items("Dictation", "Branch prefix", "Settled chats", "Last agent used", "Chat titles") },
    "build-box can’t reach mac-mini",
    "Changes to Dictation, Branch prefix, Settled chats and 2 more are waiting. Turn on mac-mini and check that Tailscale is connected on both.",
  ],
  ["a home machine that is too old", { reason: "needs_update" }, "BuildDog on mac-mini is too old to share settings", "Update it there."],
  [
    "away with a change that has no name",
    { reason: "away", count: 1 },
    "build-box can’t reach mac-mini",
    "1 change is waiting. Turn on mac-mini and check that Tailscale is connected on both.",
  ],
  [
    "not paired",
    { reason: "not_paired", count: 1, items: items("Dictation") },
    "build-box can’t get settings from mac-mini",
    "Changes to Dictation are waiting. Open BuildDog on build-box and pair it with mac-mini as your own computer.",
  ],
  [
    "too large here",
    { reason: "too_large", count: 1, items: items("codex setup") },
    "Too large to copy from build-box",
    "codex setup. Remove files that you don’t need from it on build-box.",
  ],
  [
    "too large on the home machine",
    { reason: "too_large", count: 1, items: items("codex setup"), onHome: true },
    "Too large to copy from mac-mini",
    "codex setup. Remove files that you don’t need from it on mac-mini.",
  ],
  [
    "could not write here",
    { reason: "cannot_write", count: 2, items: items("claude/CLAUDE.md", "Dictation"), message: "The disk is full." },
    "Couldn’t save on build-box",
    "claude/CLAUDE.md and Dictation. The disk is full. Check that build-box has free space and that BuildDog can change its files there.",
  ],
  [
    "could not write on the home machine",
    { reason: "cannot_write", count: 2, onHome: true },
    "Couldn’t save on mac-mini",
    "2 changes. Check that mac-mini has free space and that BuildDog can change its files there.",
  ],
])
  test(`what waits says why and what to do: ${name}`, async (t) => {
    const card = await draw(t, waits(waiting));
    assert.deepEqual(card.words(), [HOME_ROW, title, detail, KEEP]);
  });

test("with no home machine, one is chosen after a confirmation that says what happens", async (t) => {
  const card = await draw(t, state({ home: null, upToDate: false }));
  assert.deepEqual(card.words(), ["Choose a home machine", "Your other computers copy its settings. Nothing syncs until you choose one."]);
  await card.press("Choose a home machine. Your other computers copy its settings. Nothing syncs until you choose one.");
  assert.deepEqual(card.asked, []);
  await card.press("mac-mini");
  assert.ok(card.words().includes("Make mac-mini your home machine?"));
  assert.ok(
    card.words().includes("Your other computers will copy mac-mini’s settings. Anything that gets replaced is kept as a backup."),
  );
  assert.deepEqual(card.asked, [], "nothing is chosen before the person confirms");
  await card.press("Make it the home machine");
  assert.deepEqual(card.asked, [["choose", MINI.environmentId]]);
  assert.equal(card.sheet(), undefined);
  assert.equal(card.words()[0], HOME_ROW);
  assert.ok(card.find(KEEP), "its own settings are offered once there is a home machine");
});

test("the sheet lists only what the desktop offers, goes back a page, and cancels without choosing", async (t) => {
  const card = await draw(t, state());
  await card.press(`${HOME_ROW}. build-box is up to date`);
  assert.equal(card.find("mac-mini").props.accessibilityState.selected, true);
  assert.equal(card.find("build-box").props.accessibilityState.selected, false);
  await card.press("build-box");
  await card.back();
  assert.ok(card.find("mac-mini"), "the system back returns to the list");
  await card.press("build-box");
  await card.press("Cancel");
  assert.equal(card.sheet(), undefined);
  assert.deepEqual(card.asked, []);
});

test("with no other machine to choose, the home machine is not a button", async (t) => {
  const card = await draw(t, state({ candidates: [MINI] }));
  assert.deepEqual(card.labels(), [KEEP]);
});

test("a pairing that may only read is offered nothing to change", async (t) => {
  const card = await draw(t, state(), { canChange: false });
  assert.deepEqual(card.words(), [HOME_ROW, "build-box is up to date"]);
  assert.deepEqual(card.labels(), []);
  const none = await draw(t, state({ home: null }), { canChange: false });
  assert.equal(none.words()[0], "No home machine yet");
  assert.deepEqual(none.labels(), []);
});

test("a pairing that is not the owner's draws nothing", async (t) => {
  const card = await draw(t, state(), { answer: null });
  assert.deepEqual(card.words(), []);
});

test("a desktop that lacks the home machine asks for an update", async (t) => {
  const card = await draw(t, state(), { answer: { needsUpdate: true } });
  assert.deepEqual(card.words(), ["Update BuildDog on build-box", "Then it can share settings with your other computers."]);
  assert.deepEqual(card.labels(), []);
});

test("keeping its own settings is switched on and off, and says nothing of being behind", async (t) => {
  const card = await draw(t, state({ upToDate: false }));
  assert.equal(card.find(KEEP).props.accessibilityState.checked, false);
  await card.press(KEEP);
  assert.equal(card.find(KEEP).props.accessibilityState.checked, true);
  assert.deepEqual(card.words(), [HOME_ROW, KEEP]);
  await card.press(KEEP);
  assert.deepEqual(card.asked, [["setTakesPart", false], ["setTakesPart", true]]);
});

test("a change that the desktop refuses is said, and nothing on the card moves", async (t) => {
  const refused = { ok: false, message: "That machine can’t be your home machine." };
  const card = await draw(t, state(), { calls: { choose: refused, setTakesPart: { ok: false } } });
  await card.press(KEEP);
  assert.equal(card.find(KEEP).props.accessibilityState.checked, false);
  assert.ok(card.words().includes("Couldn’t change the setting."));
  await card.press(`${HOME_ROW}. build-box is up to date`);
  await card.press("build-box");
  await card.press("Make it the home machine");
  assert.equal(card.words()[0], HOME_ROW);
  assert.ok(card.words().includes("Your home machine didn’t change. That machine can’t be your home machine."));
});

test("a desktop whose policy switches the home machine off says so, and offers nothing to change", async (t) => {
  const notAllowed = "Acme has turned off sharing settings.";
  const card = await draw(t, state({ upToDate: false, notAllowed }));
  assert.deepEqual(card.words(), [HOME_ROW, notAllowed]);
  assert.deepEqual(card.labels(), []);
  const none = await draw(t, state({ home: null, upToDate: false, notAllowed }));
  assert.deepEqual(none.words(), ["No home machine yet", notAllowed]);
});

test("a home machine that a policy keeps from sharing is said in the policy's words", async (t) => {
  const message = "Acme doesn’t let mac-mini share settings with your other computers.";
  const card = await draw(t, waits({ reason: "away", count: 1, items: items("Dictation"), message }));
  assert.deepEqual(card.words(), [HOME_ROW, message, "Changes to Dictation are waiting.", KEEP]);
});
