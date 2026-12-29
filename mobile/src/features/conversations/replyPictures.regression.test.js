/* global __dirname */
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { createRequire } = require("node:module");
const { test } = require("node:test");

const build = path.resolve(__dirname, "../../../.mobile-test-build/mobile/src/features/conversations");
const settle = () => new Promise((resolve) => setImmediate(resolve));

/**
 * The production components that draw a picture, run as functions: `draw`
 * mounts a new element down to its `<Image>` and answers the file that it
 * shows. One phone keeps what it read for as long as the app runs.
 */
function phone() {
  let slots = [];
  let cursor = 0;
  const effects = [];
  const react = {
    useState(value) {
      const slot = (slots[cursor++] ??= { value: typeof value === "function" ? value() : value });
      return [slot.value, (next) => (slot.value = typeof next === "function" ? next(slot.value) : next)];
    },
    useRef: (value) => react.useState({ current: value })[0],
    useMemo: (factory) => factory(),
    useEffect: (effect) => effects.push(effect),
    createContext: () => null,
  };
  const loaded = new Map();
  let live = null;
  const load = (name) => {
    if (loaded.has(name)) return loaded.get(name);
    const file = path.join(build, `${name}.js`);
    const localRequire = createRequire(file);
    const module = { exports: {} };
    loaded.set(name, module.exports);
    vm.runInNewContext(fs.readFileSync(file, "utf8"), {
      module,
      exports: module.exports,
      require(id) {
        if (id === "react") return react;
        if (id === "react/jsx-runtime") {
          const element = (type, props) => ({ type, props });
          return { jsx: element, jsxs: element, Fragment: "Fragment" };
        }
        if (id === "react-native")
          return new Proxy({ StyleSheet: { create: (styles) => styles } }, { get: (known, key) => known[key] ?? String(key) });
        if (id === "./ConversationImage") return load("ConversationImage");
        if (id === "./ZoomablePicture") return { ZoomablePicture: "ZoomablePicture" };
        if (id.endsWith("/document/Commenting")) return { useCommenting: () => ({ on: false, pins: [] }), CommentPins: "CommentPins" };
        if (id.endsWith("/components/KeyboardRoom")) return { KeyboardRoom: "KeyboardRoom", useFootInset: () => 0 };
        if (id === "./ReplyMedia") return { ReplyMedia: "ReplyMedia" };
        if (id === "./liveConversation") return { useLiveConversation: () => live };
        if (id.endsWith("/theme/ThemeProvider")) return { useThemedStyles: () => ({}) };
        if (id.endsWith("/theme/tokens")) return { space: {}, radius: {}, typography: {} };
        if (id.endsWith("/components/Screen")) return { Screen: "Screen" };
        if (id === "./ShownStepCards") return { FileViewCard: "FileViewCard" };
        if (id === "react-native-safe-area-context" || /\/components\/(?:IconButton|Skeleton|glyphs|motion)$/u.test(id))
          return { iconSize: {}, SkeletonBlock: "SkeletonBlock" };
        if (id.endsWith("/api/desktopConversations")) return {};
        return localRequire(id);
      },
    });
    return module.exports;
  };
  const picture = (node) => {
    if (Array.isArray(node)) return node.map(picture).find(Boolean) ?? null;
    if (!node?.props) return null;
    if (typeof node.type === "function")
      return node.type.name === "PictureViewer" ? null : picture(node.type(node.props));
    return node.type === "Image" ? node.props.source.uri : picture(node.props.children);
  };
  const draw = async (element) => {
    slots = [];
    cursor = 0;
    const first = picture(element);
    effects.splice(0).forEach((effect) => effect());
    await settle();
    cursor = 0;
    const second = picture(element);
    effects.length = 0;
    return { atOnce: first, shown: second };
  };
  return {
    draw,
    reply: (api, chat, message) => {
      slots = [];
      cursor = 0;
      const files = load("ReplyFiles").useReplyFiles({ linkedFiles: true }, api, chat, "/Users/dev/app", undefined);
      return files.picture("shot.png", "The result", message);
    },
    viewer: (api, deviceId) => {
      live = { api };
      return {
        type: load("ConversationEditorFilesScreen").ConversationEditorFilesScreen,
        props: {
          conversation: { deviceId, workspaceId: "w", agentId: "a" },
          files: [{ path: "/Users/dev/app/shot.png", name: "shot.png", highlights: [] }],
          linked: true,
        },
      };
    },
  };
}

/** A machine whose one picture is what `at` says it is now. */
const machine = (name) => {
  const state = { at: 1, reads: 0 };
  return {
    state,
    api: {
      linkedPicture: async () => {
        state.reads += 1;
        return { ok: true, uri: `file:///cache/${name}-${state.at}.png` };
      },
    },
  };
};

test("a reply's picture is the one on its own chat's machine, though another machine has the same path", async () => {
  const { draw, reply } = phone();
  const [a, b] = [machine("a"), machine("b")];
  assert.equal((await draw(reply(a.api, "machine-a", "row-1"))).shown, "file:///cache/a-1.png");
  assert.equal((await draw(reply(b.api, "machine-b", "row-1"))).shown, "file:///cache/b-1.png");
});

test("a later message reads a picture that was written over, and a row that scrolls back reads nothing", async () => {
  const { draw, reply } = phone();
  const { api, state } = machine("a");
  await draw(reply(api, "machine-a", "row-1"));
  state.at = 2;
  assert.equal((await draw(reply(api, "machine-a", "row-2"))).shown, "file:///cache/a-2.png");
  assert.equal(state.reads, 2);
  assert.equal((await draw(reply(api, "machine-a", "row-1"))).atOnce, "file:///cache/a-1.png");
  assert.equal(state.reads, 2);
});

test("the file viewer reads a picture each time that it is opened, from the chat's machine", async () => {
  const { draw, viewer } = phone();
  const [a, b] = [machine("a"), machine("b")];
  assert.equal((await draw(viewer(a.api, "machine-a"))).shown, "file:///cache/a-1.png");
  a.state.at = 2;
  assert.equal((await draw(viewer(a.api, "machine-a"))).shown, "file:///cache/a-2.png");
  assert.equal((await draw(viewer(b.api, "machine-b"))).shown, "file:///cache/b-1.png");
});
