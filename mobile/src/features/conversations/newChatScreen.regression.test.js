/* global __dirname */
// New chat when its start or its schedule fails after the person has gone back.
// The screen runs as it is, under a small state and effect runner. The desktop,
// the storage and everything that is only drawn are stand-ins.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { createRequire } = require("node:module");
const { test } = require("node:test");
const ts = require("typescript");

const real = createRequire(path.resolve(__dirname, "../../../.mobile-test-build/mobile/src/features/conversations/launchLogic.js"));
const code = ts.transpileModule(fs.readFileSync(path.join(__dirname, "NewChatScreen.tsx"), "utf8"), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX },
}).outputText;
const drain = async () => {
  for (let i = 0; i < 20; i++) await new Promise((resolve) => setImmediate(resolve));
};
/** Anything that is only drawn: every name in it is itself. */
const drawn = new Proxy(function () {}, {
  get: (_, name) => (name === Symbol.toPrimitive ? () => 0 : name === "then" ? undefined : drawn),
  apply: () => drawn,
});

const session = { deviceId: "desk", desktopName: "mac-mini", baseUrl: "http://mac-mini:4100", deviceToken: "example" };
const started = { ok: true, conversation: { workspaceId: "ws", agentId: "a", name: "", cli: "", providerId: "", modelId: "", sessionId: "s" } };
const picture = { uri: "file:///one.png", name: "one.png", mediaType: "image/png" };

/** The app, with the desktop's answers in the test's hands. */
function app({ upload = async () => "upload-1" } = {}) {
  const toasts = [];
  const opened = [];
  const asked = [];
  const ask = (what) => new Promise((answer) => asked.push({ what, answer }));
  let hooks;
  const react = {
    useState(initial) {
      const at = hooks.cursor++;
      const { slots } = hooks;
      if (!(at in slots)) slots[at] = typeof initial === "function" ? initial() : initial;
      return [slots[at], (next) => void (slots[at] = typeof next === "function" ? next(slots[at]) : next)];
    },
    useRef: (current) => (hooks.slots[hooks.cursor] ??= { current }) && hooks.slots[hooks.cursor++],
    useMemo: (make) => make(),
    useCallback: (callback) => callback,
    useEffect(run, deps) {
      const { effects } = hooks;
      const at = hooks.cursor++;
      if (at in effects && deps?.every((dep, i) => Object.is(dep, effects[at].deps[i]))) return;
      hooks.due.push(() => {
        effects[at]?.stop?.();
        effects[at] = { deps, stop: run() };
      });
    },
  };
  const offers = {
    said: true,
    chatContainers: true,
    scheduleAttachments: true,
    attachFiles: true,
    schedulesOff: null,
    permissionModes: true,
    conversation: true,
  };
  const fakes = {
    react,
    "react/jsx-runtime": { jsx: (type, props) => ({ type, props }), jsxs: (type, props) => ({ type, props }), Fragment: "Fragment" },
    "@react-navigation/native": { useFocusEffect: (run) => react.useEffect(run, []) },
    "../../api/conversationLaunch": {
      ...real("../../api/conversationLaunch.js"),
      createConversation: (_target, input) => ask({ chat: input }),
    },
    "../../api/chatOffers": { useChatOffers: () => offers },
    "../../../../src/shared/copy": real("../../../../src/shared/copy/index.js"),
    "../../api/desktopConversations": {
      createDesktopConversationsApi: () => ({
        uploadImage: upload,
        list: async () => [],
      }),
    },
    "../../api/scheduledAgents": {
      canOperateSchedules: () => true,
      createScheduledAgentsApi: () => ({ create: (draft) => ask({ schedule: draft }) }),
    },
    "../../components/Toast": { useToast: () => ({ show: (toast) => void toasts.push(toast) }) },
    "../../navigation/SessionDataProvider": { useSessionData: () => ({ sessions: [session] }) },
    "./ChatsContext": { useChats: () => ({ apiFor: () => null, chats: [], desktops: [], markChatOpened() {} }) },
    "./ChatComposer": { ChatComposer: "ChatComposer" },
    "./conversationListLogic": {
      ...real("./conversationListLogic.js"),
      chatLaunchAvailability: () => ({ available: true }),
    },
    "./useProjectChoices": { useNewChatDesktops: () => [] },
    "./KnowledgeBaseSheet": { usePhoneKnowledgeBase: () => null },
    "./pickChatImage": { pickChatImages: async () => ({ images: [picture], problem: null }) },
    "../dictation/useComposerDictation": {
      useComposerDictation: () => ({ state: "idle", interim: "", wordsComing: false, typing: true, placeholder: null }),
    },
    "../../storage/modelPicks": { knownModelPicks: () => ({}), loadModelPicks: async () => ({}), rememberModelPick() {} },
    "../../storage/projectPicks": { rememberProjectPick: async () => {} },
    "../../storage/recentSetups": { knownRecentSetups: () => [], rememberRecentSetup: async () => {} },
    "../../storage/newChatPlaces": {
      ...Object.fromEntries(["keepNewChatPlacesFor", "rememberNewChatPlace", "rememberNewChatRuntimes", "rememberNewChatWorktreeOn"].map((name) => [name, () => {}])),
      savedNewChatPlace: () => ({ hue: null, folderPath: null, checkout: null, git: null }),
      savedNewChatRuntimes: () => [],
      savedNewChatWorktree: () => null,
    },
  };
  const loaded = new Map();
  const module = { exports: {} };
  vm.runInNewContext(code, {
    module,
    exports: module.exports,
    console,
    setTimeout,
    clearTimeout,
    require(name) {
      if (name in fakes) return fakes[name];
      if (!loaded.has(name)) {
        let found = drawn;
        // The logic is the real thing; a part that needs the phone to load is only drawn.
        try {
          found = real(`${name}.js`);
        } catch {}
        loaded.set(name, found);
      }
      return loaded.get(name);
    },
  });

  /** One New on the stack, from its opening until the person goes back. */
  const open = (props = {}) => {
    const mine = { slots: [], effects: [], cursor: 0, due: [] };
    const all = {
      deviceId: "desk",
      desktopName: "mac-mini",
      projectName: "shop",
      start: { kind: "project", workspaceId: "ws" },
      choice: props,
      onStarted: () => opened.push("chat"),
      onStarting: () => opened.push("starting"),
      onStartRefused: () => opened.push("refused"),
      onScheduled: () => opened.push("scheduled"),
      ...props,
    };
    const find = (matches, node) => {
      if (!node || typeof node !== "object") return null;
      if (Array.isArray(node)) return node.reduce((found, child) => found ?? find(matches, child), null);
      if (matches(node)) return node.props;
      return node.props ? find(matches, node.props.children) : null;
    };
    let screen;
    const box = () => {
      let composer;
      // Drawn until what the effects set has settled.
      for (let pass = 0; pass < 4; pass++) {
        mine.cursor = 0;
        hooks = mine;
        screen = module.exports.NewChatScreen(all);
        composer = find((node) => node.type === "ChatComposer", screen);
        for (const run of mine.due.splice(0)) run();
      }
      assert.ok(composer, "New has its composer");
      return composer;
    };
    box();
    return {
      box,
      words: () => box().input.value,
      attached: () => Array.from(box().attachments, (one) => one.name),
      type: (text) => box().input.onChangeText(text),
      container: () => box().options.onContainer(),
      inContainer: () => box().options.rows.find((row) => row.kind === "container")?.on ?? null,
      /** What New asks when it can't make the container: the line, and the button under it. */
      asks() {
        box();
        const line = find((node) => typeof node.props?.children === "string" && /fresh container/u.test(node.props.children), screen);
        return line && { line: line.children, button: find((node) => /^Run on /u.test(node.props?.label), screen) };
      },
      move: (to) => (all.choice = to) && Object.assign(all, to),
      async attach() {
        box().options.onAttach("library");
        await drain();
      },
      async send() {
        assert.equal(box().action.disabled, false, "New can send");
        box().action.onPress();
        await drain();
      },
      back: () => mine.effects.forEach((effect) => effect.stop?.()),
    };
  };
  const answer = async (result) => {
    asked.shift().answer(result);
    await drain();
  };
  return { open, answer, asked, toasts, opened, offers };
}

const refusal = { ok: false, failure: "refused", title: "mac-mini couldn’t start the chat.", message: "The container did not build." };

test("a container that fails after the person went back says so, and New opens with the words again", async () => {
  const { open, answer, asked, toasts } = app();
  const first = open();
  first.type("Fix the checkout");
  first.container();
  await first.send();
  assert.equal(asked[0].what.chat.container, true);
  first.back();
  await answer(refusal);
  assert.equal(toasts.length, 1);
  assert.match(toasts[0].title, /couldn’t start the chat/u);
  assert.match(toasts[0].message, /The container did not build\./u);
  const second = open();
  assert.equal(second.words(), "Fix the checkout");
  second.back();
  assert.equal(open().words(), "", "and only the once");
});

test("a chat that did start does not come back, whether or not its desktop said where it is", async () => {
  for (const conversation of [{ ...started.conversation, container: { environmentId: "env" } }, { ...started.conversation, container: { environmentId: null } }]) {
    const { open, answer } = app();
    const first = open();
    first.type("Fix the checkout");
    first.container();
    await first.send();
    first.back();
    await answer({ ok: true, conversation });
    assert.equal(open().words(), "");
  }
  const { open, answer } = app();
  const first = open();
  first.type("Fix the checkout");
  first.container();
  await first.send();
  first.back();
  await answer({ ok: false, failure: "refused", started: true, title: "mac-mini didn’t say which chat it started.", message: "Find it under Chats." });
  assert.equal(open().words(), "");
});

test("a schedule that fails after the person went back comes back whole, and one that was made does not", async () => {
  const { open, answer, asked, toasts } = app();
  const first = open({ initialScheduled: true });
  first.type("Read the logs");
  await first.attach();
  await first.send();
  assert.equal(asked[0].what.schedule.prompt, "Read the logs");
  first.back();
  await answer({ ok: false, message: "The schedule was refused." });
  assert.equal(toasts.length, 1);
  assert.match(toasts[0].title, /The schedule was refused\./u);
  const second = open();
  assert.equal(second.words(), "Read the logs");
  assert.deepEqual(second.attached(), ["one.png"]);
  assert.equal(second.box().action.schedule, true, "it is a schedule still, and not a chat that starts at once");
  await second.send();
  second.back();
  await answer({ ok: true, data: {} });
  assert.equal(open().words(), "");
});

test("a chat that started and whose picture then failed is gone on in, not started twice", async () => {
  let tries = 0;
  const { open, answer, asked, opened, toasts } = app({
    upload: async () => {
      if (++tries === 1) throw new Error("The picture did not go.");
      return "upload-1";
    },
  });
  const first = open();
  first.type("Look at this");
  await first.attach();
  await first.send();
  first.back();
  await answer(started);
  assert.equal(toasts.length, 1);
  const second = open();
  assert.deepEqual([second.words(), second.attached()], ["Look at this", ["one.png"]]);
  await second.send();
  assert.equal(asked.length, 0, "the desktop is not asked for a second chat");
  assert.deepEqual(opened, ["chat"]);
});

test("a project's message goes back to that project and to nothing else", async () => {
  const { open, answer } = app();
  const project = { id: "shop", name: "shop" };
  const first = open({ project });
  first.type("Plan the week");
  await first.send();
  first.back();
  await answer(refusal);
  assert.equal(open().words(), "");
  assert.equal(open({ project }).words(), "Plan the week");
});

test("a failure with New still in front is said there, with the words, and nowhere else", async () => {
  const { open, answer, toasts } = app();
  const first = open();
  first.type("Fix the checkout");
  first.container();
  await first.send();
  await answer(refusal);
  assert.equal(first.words(), "Fix the checkout");
  assert.deepEqual(toasts, []);
  first.back();
  assert.equal(open().words(), "");
});

/** A New that opens after a fresh container failed with the first one closed. */
async function afterAFailedContainer(change = () => {}, props = {}) {
  const phone = app();
  const first = phone.open();
  first.type("Fix the checkout");
  first.container();
  await first.send();
  first.back();
  await phone.answer(refusal);
  change(phone.offers);
  return { ...phone, next: phone.open(props) };
}

test("a message that was to run in a fresh container comes back with the container picked", async () => {
  const { next, asked } = await afterAFailedContainer();
  assert.equal(next.inContainer(), true);
  assert.equal(next.asks(), null);
  await next.send();
  assert.equal(asked[0].what.chat.container, true);
});

test("until the desktop has said what it offers, that message waits", async () => {
  const { next, offers, asked } = await afterAFailedContainer((said) => Object.assign(said, { said: false, chatContainers: false }));
  assert.equal(next.box().action.disabled, true);
  assert.equal(next.asks(), null, "nothing is known yet, so nothing is said");
  Object.assign(offers, { said: true, chatContainers: true });
  await next.send();
  assert.equal(asked[0].what.chat.container, true);
});

test("where the desktop no longer makes containers, New says so and starts nothing until the person chooses", async () => {
  const { next, asked } = await afterAFailedContainer((offers) => (offers.chatContainers = false));
  assert.equal(next.words(), "Fix the checkout");
  assert.equal(next.box().action.disabled, true);
  next.box().action.onPress();
  await drain();
  assert.deepEqual(asked, []);
  assert.match(next.asks().line, /mac-mini/u);
  next.asks().button.onPress();
  assert.equal(next.asks(), null);
  await next.send();
  assert.equal(asked[0].what.chat.container, undefined, "now it runs on the desktop, as the person said");
});

test("in a place that takes no container, New asks too, and choosing another place answers it", async () => {
  const { next } = await afterAFailedContainer(() => {}, { start: { kind: "none" }, projectName: "No folder" });
  assert.equal(next.box().action.disabled, true);
  assert.match(next.asks().line, /project/u);
  next.move({ start: { kind: "folder", folder: "/Users/dev/notes" }, projectName: "notes" });
  assert.equal(next.asks(), null);
  assert.equal(next.box().action.disabled, false);
});

test("a container picked in a New that is still open is not dropped without a word either", async () => {
  const { open, answer, offers } = app();
  const only = open();
  only.type("Fix the checkout");
  only.container();
  await only.send();
  offers.chatContainers = false;
  await answer(refusal);
  assert.equal(only.box().action.disabled, true);
  only.asks().button.onPress();
  assert.equal(only.box().action.disabled, false);
});
