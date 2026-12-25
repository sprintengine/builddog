/* global __dirname */
// The phone's side of a door frame's bridge: the envelope that Studio's
// bootstrap speaks, each host call passed to the desktop to be checked there,
// a client method carried out only once the desktop admitted it, and the
// door's navigation drawn by the phone and pressed back into the frame.
const assert = require("node:assert/strict");
const path = require("node:path");
const { test } = require("node:test");

const buildRoot = path.resolve(__dirname, "../../../.mobile-test-build");
const { createDoorHost, DOOR_NAV } = require(path.join(buildRoot, "mobile/src/features/doors/doorHost.js"));
const { copy } = require(path.join(buildRoot, "src/shared/copy/index.js"));

const settle = () => new Promise((resolve) => setImmediate(resolve));

function harness(overrides = {}) {
  const posted = [];
  const calls = [];
  const done = { toasts: [], doors: [], navs: [], selected: [], followed: [], links: [], left: 0, failed: [] };
  const host = createDoorHost({
    post: (message) => posted.push(message),
    call: async (method, params) => {
      calls.push({ method, params });
      return overrides.answer ? overrides.answer(method, params) : { ok: true, result: { from: "desktop" } };
    },
    client: {
      toast: (params) => done.toasts.push(params),
      openDoor: (id) => {
        done.doors.push(id);
        return id === "help";
      },
      followStudioEvent: (event, deliver) => {
        done.followed.push(event);
        done.deliver = deliver;
        return () => done.followed.push(`stop ${event}`);
      },
      nav: (next) => done.navs.push(next),
      navSelected: (id) => done.selected.push(id),
      openLink: async (url) => {
        done.links.push(url);
        return overrides.agree ?? true;
      },
    },
    theme: () => ({ colorScheme: "dark", tokens: { "--bg-surface": "#111" } }),
    locale: "en-GB",
    onFailed: (message) => done.failed.push(message),
    onLeft: () => {
      done.left += 1;
    },
    ...(overrides.now ? { now: overrides.now } : {}),
  });
  const send = (message) => host.receive(JSON.stringify({ se: 1, ...message }));
  return { host, posted, calls, done, send };
}

test("ready is answered with hello: the theme and the phone's language", () => {
  const { posted, send } = harness();
  send({ kind: "evt", event: "ready", payload: {} });
  assert.deepEqual(posted, [
    { se: 1, kind: "evt", event: "hello", payload: { theme: { colorScheme: "dark", tokens: { "--bg-surface": "#111" } }, locale: "en-GB", client: "phone" } },
  ]);
});

test("a host call goes to the desktop, and its answer goes back to the frame", async () => {
  const { posted, calls, send } = harness();
  send({ kind: "req", id: 1, method: "storage.get", params: { key: "boards" } });
  await settle();
  assert.deepEqual(calls, [{ method: "storage.get", params: { key: "boards" } }]);
  assert.deepEqual(posted, [{ se: 1, kind: "res", id: 1, result: { from: "desktop" } }]);
});

test("a refusal from the desktop reaches the frame with its code, and nothing is carried out", async () => {
  const { posted, done, send } = harness({ answer: () => ({ ok: false, code: "not_permitted", message: "No." }) });
  send({ kind: "req", id: 2, method: "toast", params: { tone: "good", message: "Saved" } });
  await settle();
  assert.deepEqual(done.toasts, []);
  assert.deepEqual(posted[0].error, { code: "not_permitted", message: "No.", retryable: false });
});

test("a client method is carried out on the phone once the desktop admitted it", async () => {
  const { posted, calls, done, send } = harness();
  send({ kind: "req", id: 3, method: "toast", params: { tone: "good", message: "Saved" } });
  send({ kind: "req", id: 4, method: "doors.open", params: { id: "help" } });
  send({ kind: "req", id: 5, method: "tabs.focus", params: { workspaceId: "w", kind: "chat", id: "a" } });
  send({ kind: "req", id: 6, method: "chat.draft", params: { workspaceId: "w", prompt: "hi" } });
  send({ kind: "req", id: 8, method: "chat.quote", params: { workspaceId: "w", id: "a", text: "Words" } });
  await settle();
  assert.deepEqual(calls.map((call) => call.method), ["toast", "doors.open", "tabs.focus", "chat.draft", "chat.quote"]);
  assert.deepEqual(done.toasts, [{ tone: "good", message: "Saved" }]);
  assert.deepEqual(done.doors, ["help"]);
  const byId = Object.fromEntries(posted.map((message) => [message.id, message]));
  assert.deepEqual(byId[3].result, { ok: true });
  assert.deepEqual(byId[4].result, { opened: true });
  assert.deepEqual(byId[5].result, { focused: false });
  assert.deepEqual(byId[8].result, { quoted: false });
  assert.equal(byId[6].error.message, copy.phone.doors.noChatDraft);
});

test("a desktop event is followed once, handed to the frame, and let go with the door", async () => {
  const { host, posted, done, send } = harness();
  send({ kind: "req", id: 7, method: "events.subscribe", params: { event: "workspace.created" } });
  send({ kind: "req", id: 8, method: "events.subscribe", params: { event: "workspace.created" } });
  await settle();
  assert.deepEqual(done.followed, ["workspace.created"]);
  done.deliver({ id: "w1" });
  assert.deepEqual(posted.at(-1), { se: 1, kind: "evt", event: "studio", payload: { event: "workspace.created", payload: { id: "w1" } } });
  host.dispose();
  assert.deepEqual(done.followed, ["workspace.created", "stop workspace.created"]);
});

test("the navigation is the phone's list: set and selected by the frame, pressed back into it once it is ready", async () => {
  const { host, posted, done, send } = harness();
  send({ kind: "req", id: 9, method: DOOR_NAV.set, params: { items: [{ id: "a", label: "Export flow" }, { id: "x" }], create: { label: "New board" } } });
  send({ kind: "req", id: 10, method: DOOR_NAV.select, params: { id: "a" } });
  send({ kind: "req", id: 11, method: DOOR_NAV.set, params: { items: "nope" } });
  await settle();
  assert.deepEqual(done.navs, [{ items: [{ id: "a", label: "Export flow" }], selected: null, create: { label: "New board" } }]);
  assert.deepEqual(done.selected, ["a"]);
  const byId = Object.fromEntries(posted.map((message) => [message.id, message]));
  assert.deepEqual(byId[9].result, { ok: true });
  assert.equal(byId[11].error.code, "invalid_params");
  posted.length = 0;
  // Pressed before the frame is ready: held, and sent after its hello.
  host.press("nav.select", { id: "a" });
  host.press("nav.create", {});
  assert.deepEqual(posted, []);
  send({ kind: "evt", event: "ready", payload: {} });
  host.press("nav.menu", { id: "a", action: "delete" });
  assert.equal(posted[0].event, "hello");
  assert.deepEqual(posted.slice(1), [
    { se: 1, kind: "evt", event: "nav.select", payload: { id: "a" } },
    { se: 1, kind: "evt", event: "nav.create", payload: {} },
    { se: 1, kind: "evt", event: "nav.menu", payload: { id: "a", action: "delete" } },
  ]);
});

test("the navigation is the desktop's to admit first, as every client method is", async () => {
  const { posted, calls, done, send } = harness({ answer: () => ({ ok: false, code: "not_permitted", message: "No." }) });
  send({ kind: "req", id: 15, method: DOOR_NAV.set, params: { items: [{ id: "a", label: "Export flow" }] } });
  await settle();
  assert.deepEqual(calls.map((call) => call.method), [DOOR_NAV.set]);
  assert.deepEqual(done.navs, []);
  assert.equal(posted[0].error.code, "not_permitted");
});

test("links.open opens a web address once the desktop admitted it, and refuses any other address", async () => {
  const { posted, calls, done, send } = harness();
  send({ kind: "req", id: 16, method: "links.open", params: { url: "https://github.com/acme/app/pull/12" } });
  send({ kind: "req", id: 17, method: "links.open", params: { url: "javascript:alert(1)" } });
  send({ kind: "req", id: 18, method: "links.open", params: { url: "file:///Users/dev/notes.txt" } });
  send({ kind: "req", id: 19, method: "links.open", params: {} });
  await settle();
  assert.deepEqual(calls.map((call) => call.method), ["links.open"], "only the web address reaches the desktop");
  assert.deepEqual(done.links, ["https://github.com/acme/app/pull/12"]);
  const byId = Object.fromEntries(posted.map((message) => [message.id, message]));
  assert.deepEqual(byId[16].result, { opened: true });
  for (const id of [17, 18, 19]) assert.equal(byId[id].error.code, "invalid_params");

  // The person said no: nothing opened.
  const declined = harness({ agree: false });
  declined.send({ kind: "req", id: 20, method: "links.open", params: { url: "http://example.com/" } });
  await settle();
  assert.deepEqual(declined.posted[0].result, { opened: false });

  // The desktop refused it: the person is never asked.
  const refused = harness({ answer: () => ({ ok: false, code: "not_permitted", message: "No." }) });
  refused.send({ kind: "req", id: 21, method: "links.open", params: { url: "https://example.com/" } });
  await settle();
  assert.deepEqual(refused.done.links, []);
});

test("a link that the desktop admits after the door closed does not open", async () => {
  let release;
  const { done, host, send } = harness({ answer: () => new Promise((resolve) => (release = () => resolve({ ok: true, result: null }))) });
  send({ kind: "req", id: 22, method: "links.open", params: { url: "https://example.com/" } });
  await settle();
  host.dispose();
  release();
  await settle();
  assert.deepEqual(done.links, []);
});

test("a message past the frame's budget is refused, and one that is not the envelope is ignored", async () => {
  const { posted, calls, host, send } = harness();
  send({ kind: "req", id: 12, method: "storage.set", params: { value: "x".repeat(70 * 1024) } });
  host.receive("not json");
  host.receive(JSON.stringify({ se: 2, kind: "req", id: 13, method: "storage.get" }));
  await settle();
  assert.deepEqual(calls, []);
  assert.equal(posted.length, 1);
  assert.equal(posted[0].error.code, "too_large");
});

test("a call that the frame gave up on is answered into nothing", async () => {
  let release;
  const { posted, send } = harness({ answer: () => new Promise((resolve) => (release = () => resolve({ ok: true, result: 1 }))) });
  send({ kind: "req", id: 14, method: "storage.get", params: {} });
  send({ kind: "cancel", id: 14 });
  release();
  await settle();
  assert.deepEqual(posted, []);
});

test("a frame that leaves its document, or loads a second one, ends the bridge", () => {
  const first = harness();
  first.send({ kind: "evt", event: "leaving", payload: {} });
  first.send({ kind: "evt", event: "ready", payload: {} });
  assert.equal(first.done.left, 1);
  assert.deepEqual(first.posted, []);
  const second = harness();
  second.host.receive('{"door":"left"}');
  assert.equal(second.done.left, 1);
});

test("a frame that could not draw says why", () => {
  const { done, send } = harness();
  send({ kind: "evt", event: "failed", payload: { message: "main.js:1:1 boom" } });
  assert.deepEqual(done.failed, ["main.js:1:1 boom"]);
});
