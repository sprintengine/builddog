/* global __dirname */
const assert = require("node:assert/strict");
const Module = require("node:module");
const path = require("node:path");
const { test } = require("node:test");

// A press on a link to a sub-agent, in a reply: the real link and the real ask
// of the chat's server, over a small stand-in for React and React Native.

const buildRoot = path.resolve(__dirname, "../../../.mobile-test-build/mobile/src");
const context = (value) => ({ Provider: "Provider", value });
const react = {
  createContext: context,
  createElement: (type, props, children) => ({ type, props: { ...props, children } }),
  useContext: (from) => from.value,
  useEffect: () => undefined,
  useMemo: (make) => make(),
  useRef: (current) => ({ current }),
  useSyncExternalStore: (_subscribe, read) => read(),
};
const jsx = (type, props) => ({ type, props });
const NavigationContext = context(undefined);
const SessionDataContext = context(null);
const ChatsContext = context(null);
let openedUrls = [];
let targets = [];
let subagents = [];
const stubs = {
  react,
  "react/jsx-runtime": { jsx, jsxs: jsx, Fragment: "Fragment" },
  "react-native": {
    Alert: {},
    Linking: { openURL: async (url) => void openedUrls.push(url) },
    StyleSheet: { create: (styles) => styles, flatten: (style) => style },
    Text: "Text",
  },
  "react-native-svg": { Path: "Path" },
  "@react-navigation/native": { NavigationContext },
  "../../navigation/SessionDataProvider": { SessionDataContext },
  "./ChatsContext": { ChatsContext },
  "../../theme/ThemeProvider": { useTheme: () => ({ colors: {} }) },
  "../../components/glyphs": { CliLogo: "CliLogo" },
  "../../components/glyphs/Glyph": { GlyphFrame: "GlyphFrame", iconSize: {} },
  "../../api/desktopStudio": { studioTargetOf: (target) => target, holdCarriedForRead: () => () => undefined },
  "../../api/desktopConversations": {
    createDesktopConversationsApi: (target) => {
      targets.push(target);
      return {
        list: async () => [{ workspaceId: "ws", agentId: "bot", title: "Biscuit" }],
        artifacts: { subagents: async () => subagents },
      };
    },
  },
};
const load = Module._load;
Module._load = function (name, parent, isMain) {
  const ours = parent?.filename?.startsWith(buildRoot);
  return ours && Object.hasOwn(stubs, name) ? stubs[name] : load.call(this, name, parent, isMain);
};
const { ChatLinkText } = require(path.join(buildRoot, "features/conversations/ChatLinkText.js"));
const { ChatAroundContext } = require(path.join(buildRoot, "features/conversations/chatAround.js"));
Module._load = load;

const HREF = "builddog://chat/env-bots/ws?agent=helper&under=bot";
const press = async (link = {}) => {
  openedUrls = [];
  targets = [];
  const pushed = [];
  NavigationContext.value = { push: (...args) => pushed.push(args) };
  SessionDataContext.value = {
    sessions: [{ deviceId: "d1", baseUrl: "http://mac-mini:4100", deviceToken: "mctn_example", environmentId: "env-mac-mini", status: "online" }],
    sharedPlaces: null,
  };
  ChatsContext.value = { chats: [] };
  ChatAroundContext.value = { deviceId: "d1#env-bots", workspaceId: "ws" };
  const chat = { kind: "chat", environmentId: "env-bots", chatId: "ws", agentId: "helper", under: ["bot"], ...link };
  ChatLinkText({ link: chat, href: HREF, label: "The helper", style: {} }).props.onPress();
  await new Promise((resolve) => setTimeout(resolve, 10));
  return pushed;
};

test("a link to a dog bot's sub-agent, in the bot's chat, opens the sub-agent from the bots' own server", async () => {
  subagents = [{ workspaceId: "ws", agentId: "helper", title: "Helper", status: "running", startedAt: 1 }];
  const [[route, params], ...more] = await press();
  assert.equal(more.length, 0);
  assert.equal(route, "Conversation");
  assert.equal(params.deviceId, "d1#env-bots");
  assert.equal(params.thread.agentId, "helper");
  assert.equal(params.parent.agentId, "bot");
  assert.equal(targets.at(-1).container, "env-bots");
  assert.deepEqual(openedUrls, []);
});

test("a link to a chat elsewhere, or to a sub-agent that is gone, goes to the screen that looks for it", async () => {
  assert.deepEqual(await press({ environmentId: "env-away" }), []);
  assert.deepEqual(openedUrls, [HREF]);
  subagents = [];
  assert.deepEqual(await press(), []);
  assert.deepEqual(openedUrls, [HREF]);
});
