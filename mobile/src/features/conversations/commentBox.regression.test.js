/* global __dirname */
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { createRequire } = require("node:module");

const root = path.resolve(__dirname, "../../../.mobile-test-build/mobile/src");
const { artifactCitation, artifactContentKey } = require(`${root}/features/conversations/chatArtifacts.js`);
const { draftKey } = require(`${root}/features/conversations/composerDrafts.js`);
const { splitQuoteDraft } = require(`${root}/features/conversations/quoteLogic.js`);
const { visualKey } = require("../../../.mobile-test-build/src/shared/chat-quotes.js");

const settle = () => new Promise((resolve) => setImmediate(resolve));
const chat = { deviceId: "desk", workspaceId: "ws", agentId: "agent" };
const artifact = { id: "checkout", title: "Checkout", format: "page" };
const cited = (version, x = 10) => artifactCitation(artifact, version, { spot: { x, y: 40 }, pick: null });

/** A production module with what it takes from the phone, and from React, given in `fakes`. */
function load(file, fakes) {
  const from = path.join(root, `${file}.js`);
  const real = createRequire(from);
  const module = { exports: {} };
  vm.runInNewContext(fs.readFileSync(from, "utf8"), {
    module,
    exports: module.exports,
    setTimeout,
    clearTimeout,
    require: (id) => fakes[id] ?? real(id),
  });
  return module.exports;
}

/** The app as it starts, with `stored` as the drafts on the disk and no chat opened yet. */
function app(stored = {}, sendToClosedChat = async () => undefined, { takesPictures = true, uploadMarkedPictures = async () => [] } = {}) {
  const disk = Object.fromEntries(Object.entries(stored).map(([key, text]) => [key, { text, at: Date.now() }]));
  const drafts = load("storage/composerDrafts", {
    "react-native": { AppState: { addEventListener: () => ({ remove() {} }) } },
    "expo-file-system": {
      Paths: { document: "" },
      File: class {
        exists = true;
        text = async () => JSON.stringify(disk);
        write() {}
      },
    },
  });
  const { chatCommentBox, holdOpenChat } = load("features/conversations/commentBox", {
    "../../storage/composerDrafts": drafts,
    "./usePhoneConversation": { sendToClosedChat },
    "./markedPictures": { uploadMarkedPictures },
  });
  const box = chatCommentBox({ chat, name: "Checkout", desktop: null, api: {}, quoteTokens: true, takesPictures: () => takesPictures });
  return { drafts, box, holdOpenChat, draft: () => drafts.peekComposerDraft(draftKey(chat)) };
}

/** `useCommenting` as a screen runs it, drawn again after each change. */
function commenting(box) {
  const slots = [];
  let cursor = 0;
  let key = 1;
  const slot = (make) => (slots[cursor] ??= make()) && slots[cursor++];
  const { useCommenting: comments } = load("components/document/Commenting", {
    react: {
      useState(value) {
        const held = slot(() => ({ value: typeof value === "function" ? value() : value }));
        return [held.value, (next) => void (held.value = typeof next === "function" ? next(held.value) : next)];
      },
      useRef: (current) => slot(() => ({ current })),
      useMemo: (make) => make(),
      useEffect: () => undefined,
      useSyncExternalStore: (_subscribe, read) => read(),
    },
    "react/jsx-runtime": { jsx: (type, props) => ({ type, props }), jsxs: (type, props) => ({ type, props }) },
    "react-native": { StyleSheet: { create: (styles) => styles } },
    ...Object.fromEntries(
      [
        "../../features/dictation/DictationButton",
        "../../features/dictation/useComposerDictation",
        "../../theme/ThemeProvider",
        "../../features/conversations/toolGlyphs",
        "../IconButton",
        "../PrimaryButton",
        "../SendButton",
        "../Toggle",
      ].map((id) => [id, {}]),
    ),
    "../glyphs": { iconSize: {} },
    "../../theme/tokens": { space: {}, radius: {}, typography: {}, fontWeight: {} },
  });
  const draw = () => {
    cursor = 0;
    return comments({ chat: box, contentKey: visualKey(artifactContentKey("checkout", key)), cite: ({ spot }) => cited(key, spot.x) });
  };
  draw().button.props.onPress();
  return { draw, show: (version) => void (key = version), tap: (x) => draw().place({ spot: { x, y: 40 }, pick: null }), box: () => draw().foot.props };
}

test("a comment written before any chat was opened keeps the draft that is on the disk, and its number", async () => {
  const before = app();
  await before.box.keep({ citation: cited(1), comment: "Bigger" });
  const { box, draft } = app({ [draftKey(chat)]: before.draft() });
  await box.keep({ citation: cited(1, 20), comment: "Blue" });
  assert.deepEqual(splitQuoteDraft(draft()).quotes.map(({ n, comment }) => [n, comment]), [[1, "Bigger"], [2, "Blue"]]);
});

test("the comments that wait are read for an artifact that is opened before any chat", async () => {
  const { box, draft } = app({ [draftKey(chat)]: "and ship it" });
  let told = 0;
  box.draft.subscribe(() => told++);
  await settle();
  assert.equal(told, 1);
  assert.equal(draft(), "and ship it");
});

test("a comment goes through the chat's own screen while it is open, and leaves the draft only once it is sent", async () => {
  const closed = [];
  const { box, draft, holdOpenChat } = app({}, async (_chat, _api, message) => void closed.push(message));
  await box.keep({ citation: cited(1), comment: "Bigger" });
  const [{ token }] = splitQuoteDraft(draft()).quotes;
  const release = holdOpenChat(chat, { send: () => Promise.reject(new Error("Not connected")), said: () => [] });
  assert.deepEqual({ ...(await box.sendKept([token])) }, { ok: false, message: "Not connected" });
  assert.equal(draft(), token);
  release();
  assert.equal((await box.sendKept([token])).ok, true);
  assert.deepEqual([closed, draft()], [[token], ""]);
});

test("a comment takes the marked copy of its picture along, to an open chat and to a closed one", async () => {
  const closed = [];
  const asked = [];
  const uploadMarkedPictures = async (message) => (asked.push(message), ["marked-1"]);
  const { box, holdOpenChat } = app({}, async (_chat, _api, _message, ids) => void closed.push(...ids), { uploadMarkedPictures });
  const open = [];
  const release = holdOpenChat(chat, { send: async (_message, ids) => void open.push(...ids), said: () => [] });
  assert.equal((await box.send({ citation: cited(1), comment: "Bigger" })).ok, true);
  release();
  assert.equal((await box.send({ citation: cited(1), comment: "Bigger" })).ok, true);
  assert.deepEqual([open, closed, asked.length], [["marked-1"], ["marked-1"], 2]);
});

test("a comment goes as words to an agent that takes no pictures", async () => {
  const closed = [];
  const uploadMarkedPictures = async () => assert.fail("nothing is drawn for it");
  const { box } = app({}, async (_chat, _api, _message, ids) => void closed.push(ids.length), { takesPictures: false, uploadMarkedPictures });
  assert.equal((await box.send({ citation: cited(1), comment: "Bigger" })).ok, true);
  assert.deepEqual(closed, [0]);
});

test("words that were typed stay when the agent saves another version, and are still about the one they were put on", async () => {
  const { box, draft } = app();
  const screen = commenting(box);
  screen.tap(10);
  screen.box().onText("Bigger");
  screen.show(2);
  assert.equal(screen.box().text, "Bigger");
  assert.equal(screen.draw().pins.length, 0);
  await screen.box().onWritten("Bigger", false);
  assert.equal(splitQuoteDraft(draft()).quotes[0].visual.name, cited(1).visual.name);
  assert.equal(screen.draw().writing, false);
});

test("a tap on another comment's pin does not drop the words that were typed", async () => {
  const { box } = app();
  const screen = commenting(box);
  await box.keep({ citation: cited(1), comment: "Bigger" });
  screen.tap(20);
  screen.box().onText("Blue");
  screen.draw().openPin(1);
  assert.equal(screen.box().text, "Blue");
  assert.equal(screen.draw().back(), true);
  screen.draw().openPin(1);
  assert.equal(screen.box().text, "Bigger");
});

test("a send that ends after its box was closed leaves the next comment alone", async () => {
  const { box, holdOpenChat } = app();
  let sent;
  holdOpenChat(chat, { send: () => new Promise((resolve) => (sent = resolve)), said: () => [] });
  const screen = commenting(box);
  screen.tap(10);
  const sending = screen.box().onWritten("Bigger", true);
  await settle();
  screen.draw().back();
  screen.tap(20);
  screen.box().onText("Blue");
  sent();
  await sending;
  assert.equal(screen.box().text, "Blue");
});

test("a pin shows the number that its comment is kept under", async () => {
  const { box, draft, holdOpenChat } = app();
  await box.keep({ citation: cited(1), comment: "Bigger" });
  const said = draft();
  box.drop(splitQuoteDraft(said).quotes[0].token);
  await settle();
  holdOpenChat(chat, { send: async () => undefined, said: () => [said] });
  const screen = commenting(box);
  screen.tap(10);
  assert.equal(screen.draw().pins[0].n, 2);
});

test("a draft saved before the drafts are read keeps those of the other chats", async () => {
  const other = draftKey({ ...chat, agentId: "other" });
  const { drafts, draft } = app({ [other]: "Half a message" });
  drafts.saveComposerDraft(draftKey(chat), "Hello");
  assert.equal(draft(), "Hello");
  assert.equal(drafts.peekComposerDraft(other), undefined);
  await drafts.loadComposerDrafts();
  assert.equal(draft(), "Hello");
  assert.equal(drafts.peekComposerDraft(other), "Half a message");
});
