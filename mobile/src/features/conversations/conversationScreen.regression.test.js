/* global __dirname */
// What a chat's screen does when something on it is pressed. The screen is too
// large to draw here, so each case takes the screen's own expressions out of
// its source by name, types dropped, and runs them with stand-ins for the
// state around them. A renamed one fails its case.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { test } = require("node:test");
const ts = require("typescript");

const plain = (text) =>
  ts.transpileModule(text, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;

const file = path.join(__dirname, "ConversationScreen.tsx");
const source = ts.createSourceFile(file, fs.readFileSync(file, "utf8"), ts.ScriptTarget.ES2022, true, ts.ScriptKind.TSX);

/** The first node of the screen's source that `matches`. */
function find(matches, root = source) {
  if (matches(root)) return root;
  return ts.forEachChild(root, (child) => find(matches, child)) ?? null;
}
/** What a `const` of the screen is set to. */
function valueOf(name) {
  const found = find((node) => ts.isVariableDeclaration(node) && node.name.getText() === name);
  assert.ok(found?.initializer, `the screen has no ${name}`);
  return found.initializer.getText();
}
/** What the screen hands one of its parts. */
function propOf(part, name) {
  const element = find((node) => (ts.isJsxSelfClosingElement(node) || ts.isJsxOpeningElement(node)) && node.tagName.getText() === part);
  const prop = element && find((node) => ts.isJsxAttribute(node) && node.name.getText() === name, element.attributes);
  assert.ok(prop, `${part} is given no ${name}`);
  return prop.initializer.expression.getText();
}
const run = (text, scope) => vm.runInNewContext(plain(`(${text})`), scope);

/** The phone's own hand-over between sheets, on one platform. */
function handoffOn(OS) {
  const module = { exports: {} };
  vm.runInNewContext(plain(fs.readFileSync(path.join(__dirname, "../../components/useSheetHandoff.ts"), "utf8")), {
    module,
    exports: module.exports,
    require: (name) =>
      name === "react" ? { useRef: (current) => ({ current }), useCallback: (callback) => callback } : { Platform: { OS } },
  });
  return module.exports.useSheetHandoff();
}

/** A chat's screen as its page and its other buttons open things from it. */
function opening(OS, { inProjectChat = true, turns = 2 } = {}) {
  const opened = [];
  const sheetHandoff = handoffOn(OS);
  const scope = {
    sheetHandoff,
    inProjectChat,
    hasSubagents: true,
    openable: Array.from({ length: turns }, (_, turnSeq) => ({ turnSeq })),
    openProject: () => opened.push("project sheet"),
    onOpenAgents: () => opened.push("subagents screen"),
    onOpenChanges: (turnSeq) => opened.push(`changes of turn ${turnSeq}`),
    setSheet: (sheet) => opened.push(`${sheet} sheet`),
  };
  for (const name of ["openAgents", "openAgentsFromPage", "openChanges", "openChangesFromPage"]) scope[name] = run(valueOf(name), scope);
  return {
    opened,
    pageGone: sheetHandoff.onDismiss,
    page: { agents: run(propOf("ChatPage", "onOpenAgents"), scope), changes: run(propOf("ChatPage", "onOpenChanges"), scope) },
    direct: { agents: scope.openAgents, changes: scope.openChanges },
  };
}

test("on an iPhone, a sheet that the chat's page opens waits until the page has gone", () => {
  for (const [row, sheet] of [["agents", "project sheet"], ["changes", "changes sheet"]]) {
    const chat = opening("ios");
    chat.page[row]();
    assert.deepEqual(chat.opened, [], `${row}: iOS would never show it over the page`);
    chat.pageGone();
    assert.deepEqual(chat.opened, [sheet]);
    chat.pageGone();
    assert.deepEqual(chat.opened, [sheet], "and it opens once");
  }
});

test("the same sheets open at once where no page is closing, and on Android", () => {
  const chat = opening("ios");
  chat.direct.agents();
  chat.direct.changes();
  assert.deepEqual(chat.opened, ["project sheet", "changes sheet"]);
  const android = opening("android");
  android.page.agents();
  android.page.changes();
  assert.deepEqual(android.opened, ["project sheet", "changes sheet"]);
});

test("a screen that the chat's page opens does not wait", () => {
  const chat = opening("ios", { inProjectChat: false, turns: 1 });
  chat.page.agents();
  chat.page.changes();
  assert.deepEqual(chat.opened, ["subagents screen", "changes of turn 0"]);
});

test("going to a quote's reply leaves the end of the chat, so what streams in does not take the reader back", () => {
  const quote = { n: 1 };
  const row = { id: "r2" };
  const did = [];
  const scrollRetries = { current: 3 };
  // The handler stands in an object that is spread into the sheet, where the quote has a reply to go to.
  const handler = find((node) => ts.isPropertyAssignment(node) && node.name.getText() === "onGoToSource");
  assert.ok(handler, "the screen has no onGoToSource");
  run(handler.initializer.getText(), {
    shownQuote: { quote },
    quoteSource: () => row,
    setShownQuote: () => {},
    setMarkedQuote: () => {},
    chat: { rows: [{ id: "r1" }, row, { id: "r3" }], page: { hasMore: false }, setNotice: () => did.push("notice") },
    follow: (value) => did.push(`follow ${value}`),
    scrollRetries,
    reducedMotion: false,
    list: { current: { scrollToIndex: ({ index }) => did.push(`scroll to ${index}`) } },
  })();
  assert.deepEqual(did, ["follow false", "scroll to 1"]);
  assert.equal(scrollRetries.current, 0, "a row not measured yet gets all its tries");
});

/** The send of a chat whose box is set for a time, with the desktop's answer in the test's hands. */
function scheduling({ text = "Check the build", uploads = [] } = {}) {
  let answer;
  const box = { text, sendAt: Date.now() + 60_000 };
  const said = [];
  const asked = [];
  const drafts = new Map([["draft", text]]);
  const words = { thatTimeHasPassedPick: "passed", aScheduledMessageCarriesText: "text only", couldNotQueueTheMessage: "failed" };
  const mounted = { current: true };
  const scope = {
    canOperate: true,
    uploading: false,
    sending: false,
    sendHeld: { current: false },
    dictation: { state: "idle", interim: "" },
    dictatedDraft: (typed) => typed,
    text,
    uploads,
    adding: [],
    notAdded: () => false,
    appCopy: { phone: { conversations: { conversationScreen: words } } },
    haptics: { tap: () => {} },
    setSending: () => {},
    setJustSent: () => {},
    setFinishingDictation: () => {},
    setControlNote: () => {},
    sideQuestionOf: () => null,
    activeThread: {},
    sendAt: box.sendAt,
    setSendAt: (at) => (box.sendAt = at),
    setText: (next) => (box.text = typeof next === "function" ? next(box.text) : next),
    messageForDesktop: (message) => message,
    trimMessageText: (message) => message.trim(),
    withoutSentWords: (typed, sent) => (typed.startsWith(sent) ? typed.slice(sent.length).trimStart() : typed),
    chat: {
      setNotice: (notice) => said.push(notice),
      scheduleMessage: (message) => {
        asked.push(message);
        return new Promise((resolve) => (answer = resolve));
      },
    },
    mounted,
    draftId: "draft",
    changeComposerDraft: async (key, change) => void drafts.set(key, change(drafts.get(key) ?? "")),
  };
  return { send: run(valueOf("send"), scope), answer: (result) => answer(result), leave: () => (mounted.current = false), box, said, asked, drafts };
}

test("words scheduled by a chat that was left before the desktop answered are not still its draft", async () => {
  const chat = scheduling();
  const sent = chat.send();
  chat.leave();
  chat.answer({ ok: true });
  await sent;
  assert.equal(chat.drafts.get("draft"), "", "or the person sends them a second time");

  const refused = scheduling();
  const tried = refused.send();
  refused.leave();
  refused.answer({ ok: false, message: "no" });
  await tried;
  assert.equal(refused.drafts.get("draft"), "Check the build", "a refused one is kept");
});

test("Edit on a scheduled message keeps the pictures and the words that are in the box", async () => {
  const box = { text: "And the logs", uploads: [{ id: "u1", name: "shot.png" }], sendAt: null };
  const discarded = [];
  const change = (key) => (next) => (box[key] = typeof next === "function" ? next(box[key]) : next);
  const at = Date.now() + 60_000;
  const scope = {
    chat: { cancelScheduled: async () => ({ ok: true }), setNotice: () => {} },
    mounted: { current: true },
    apiNow: { current: { discardUploads: (ids) => discarded.push(...ids) } },
    uploads: box.uploads,
    setText: change("text"),
    setUploads: change("uploads"),
    setSendAt: change("sendAt"),
    defaultSendAt: (now) => now,
  };
  scope.returnToBox = run(valueOf("returnToBox"), scope);
  run(valueOf("editScheduled"), scope)("s1", "Check the build", at);
  await new Promise(setImmediate);
  assert.equal(box.text, "And the logs\nCheck the build");
  assert.equal(box.sendAt, at);
  assert.deepEqual(discarded, []);
  assert.deepEqual(box.uploads.map((upload) => upload.id), ["u1"]);
});

test("Schedule with a picture in the box can be pressed, and says that a scheduled message is text", async () => {
  const chat = scheduling({ uploads: [{ id: "u1", name: "shot.png" }] });
  void chat.send();
  await new Promise(setImmediate);
  assert.deepEqual(chat.said, ["text only"]);
  assert.deepEqual(chat.asked, []);
  assert.equal(chat.box.text, "Check the build");
  assert.notEqual(chat.box.sendAt, null, "the time is kept too");

  const disabled = find((node) => ts.isPropertyAssignment(node) && node.name.getText() === "disabled" && node.initializer.getText().includes("!hasText"));
  assert.equal(run(disabled.initializer.getText(), { uploading: false, sending: false, hasText: true, sendAt: 1, uploads: [{}], adding: [] }), false);
});
