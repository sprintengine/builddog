/* global __dirname */
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { createRequire } = require("node:module");
const { test } = require("node:test");
const compiled = path.resolve(
  __dirname,
  "../../../.mobile-test-build/mobile/src/features/conversations/usePhoneConversation.js",
);
const localRequire = createRequire(compiled);
const { createConversationCacheStore, MAX_FAILED_SENDS, MAX_PENDING_SENDS } = localRequire(
  "../../storage/conversationCacheModel.js",
);
const settle = () => new Promise((resolve) => setImmediate(resolve));
/** Past the wait of the write after a snapshot or a fence, which lets the screen draw first. */
const drawn = () => new Promise((resolve) => setTimeout(resolve, 350));
const thread = (agentId = "a") => ({
  workspaceId: "w",
  agentId,
  phase: "idle",
  title: agentId,
});
const event = (seq, type, payload = {}) => ({
  id: `e${seq}`,
  seq,
  type,
  sessionId: "s",
  workspaceId: "w",
  agentId: "a",
  providerId: "p",
  modelId: "m",
  createdAt: seq,
  payload,
});

/** Deterministic state/effect runner for production hook closures, not a native renderer. */
function fixture(options = {}) {
  const slots = [],
    effects = [],
    connections = [],
    commands = [],
    files = new Map();
  let cursor = 0,
    selected = thread(),
    serial = 0,
    holdUpdate = null,
    rendering = false,
    again = false;
  let list = async () => [];
  const store = createConversationCacheStore({
    keys: async () => [...files.keys()],
    read: async (key) => files.get(key) ?? null,
    write: async (key, value) => {
      files.set(key, value);
    },
    remove: async (key) => {
      files.delete(key);
    },
  });
  const react = {
    useRef(value) {
      const i = cursor++;
      return (slots[i] ??= { current: value });
    },
    useState(value) {
      const i = cursor++;
      if (!slots[i])
        slots[i] = { value: typeof value === "function" ? value() : value };
      return [
        slots[i].value,
        (next) => {
          slots[i].value =
            typeof next === "function" ? next(slots[i].value) : next;
          if (rendering) again = true;
        },
      ];
    },
    useMemo(factory, deps) {
      const i = cursor++,
        old = slots[i];
      if (
        !old ||
        deps.some((value, index) => !Object.is(value, old.deps[index]))
      )
        slots[i] = { value: factory(), deps };
      return slots[i].value;
    },
    useCallback(callback, deps) {
      return react.useMemo(() => callback, deps);
    },
    useEffect(callback, deps) {
      const i = cursor++,
        old = slots[i];
      if (
        !old ||
        deps.some((value, index) => !Object.is(value, old.deps[index]))
      )
        effects.push(() => {
          old?.cleanup?.();
          slots[i] = { deps, cleanup: callback() };
        });
    },
  };
  const api = {
    list: () => list(),
    open(key, seq, handlers, options) {
      const connection = {
        key,
        seq,
        options,
        handlers,
        command(command, id) {
          const commandId = id ?? `command-${commands.length + 1}`;
          commands.push({ key, command, id: commandId });
          return commandId;
        },
        retried: 0,
        closed: false,
        cancelPending() {},
        close() {
          connection.closed = true;
        },
        foreground() {},
        retry() {
          connection.retried++;
        },
        // A read, answered by the test's own `reads`, else refused.
        read(input) {
          return connection.reads ? connection.reads(input) : Promise.reject(new Error("No answer."));
        },
      };
      connections.push(connection);
      return connection;
    },
  };
  const cache = {
    MAX_PENDING_SENDS,
    MAX_FAILED_SENDS,
    loadConversationCache: (_device, key) => store.load(key.agentId),
    updateConversationCache: async (_device, key, updater) => {
      if (holdUpdate) {
        const wait = holdUpdate;
        holdUpdate = null;
        await wait;
      }
      // A disk that refuses the write, as a phone's sometimes does.
      if (options.refuseWrite?.()) throw new Error("Cannot use shared object that was already released");
      return store.update(key.agentId, updater);
    },
  };
  const { phoneChatOffers } = localRequire("../../api/chatOffers.js");
  const offers = phoneChatOffers({
    capabilities: ["conversations", "conversation-sessions", "session-controls", "chat-lifecycle"],
    conversation: {
      protocolVersion: 1,
      minProtocolVersion: 1,
      capabilities: options.capabilities ?? [],
    },
    grant: {
      clientId: "tailnet:device",
      name: "android-phone",
      owner: false,
      scopes: options.scopes ?? ["conversation:read", "conversation:operate"],
      ceiling: "bypass",
    },
  });
  const module = { exports: {} };
  vm.runInNewContext(
    fs.readFileSync(compiled, "utf8"),
    {
      exports: module.exports,
      module,
      setTimeout,
      clearTimeout,
      // The hook's clock, where a test needs to move it.
      ...(options.clock
        ? { Date: class extends Date { static now() { return options.clock(); } } }
        : {}),
      require(name) {
        if (name === "react") return react;
        if (name === "react-native")
          return {
            AppState: {
              currentState: "active",
              addEventListener: () => ({ remove() {} }),
            },
          };
        if (name === "expo-crypto")
          return { randomUUID: () => `send-${++serial}` };
        if (name.endsWith("/desktopConversations"))
          return { createDesktopConversationsApi: () => api };
        // What the desktop's welcome says, from the case's capabilities and scopes.
        if (name.endsWith("/chatOffers"))
          return { useChatOffers: () => offers };
        if (name.endsWith("/conversationCache")) return cache;
        // Each fixture is its own app run: no transcript remembered by another.
        if (name.endsWith("/transcriptMemory")) {
          const memory = localRequire(name);
          return { ...memory, conversationTranscripts: memory.createTranscriptMemory() };
        }
        return localRequire(name);
      },
    },
    { filename: compiled },
  );
  const session = {
    deviceId: "device",
    baseUrl: "https://example.ts.net",
    deviceToken: "test-token",
    ...(options.scopes ? { tailnetScopes: options.scopes } : {}),
  };
  // A state set while rendering renders again before anything is shown, as
  // React does, and the effects of the pass that was thrown away never run.
  const render = (next = selected) => {
    selected = next;
    let result;
    do {
      again = false;
      effects.length = 0;
      cursor = 0;
      rendering = true;
      result = module.exports.usePhoneConversation(session, selected);
      rendering = false;
    } while (again);
    while (effects.length) effects.shift()();
    return result;
  };
  return {
    render,
    sendToClosedChat: (message, agentId, uploadIds, as) =>
      module.exports.sendToClosedChat({ deviceId: session.deviceId, workspaceId: "w", agentId }, api, message, uploadIds, as),
    connections,
    commands,
    store,
    hold(promise) {
      holdUpdate = promise;
    },
    list(fn) {
      list = fn;
    },
    unmount() {
      for (const slot of slots) slot?.cleanup?.();
    },
  };
}
test("raw streamed snapshots do not duplicate coalesced cached text, including pending-only writes", async () => {
  const h = fixture();
  h.render();
  await settle();
  const frames = h.connections[0].handlers;
  frames.onFrame({
    type: "snapshot",
    reset: true,
    page: {
      events: [
        event(1, "user_message", { text: "hello" }),
        event(2, "content_delta", { text: "a" }),
        event(3, "content_delta", { text: "b" }),
      ],
      hasMore: false,
      beforeCursor: null,
    },
  });
  await settle();
  frames.onFrame({
    type: "event",
    event: event(4, "content_delta", { text: "c" }),
  });
  await drawn();
  await h.render().queueSend("next");
  const cached = await h.store.load("a");
  assert.equal(
    cached.events
      .filter((item) => item.type === "content_delta")
      .map((item) => item.payload.text)
      .join(""),
    "abc",
  );
  assert.equal(cached.pending.length, 1);
  h.unmount();
});
test("live and receipt acknowledgments remove durable and optimistic sends across bounded reset", async () => {
  const h = fixture();
  h.render();
  await settle();
  const id = await h.render().queueSend("first");
  const frames = h.connections[0].handlers;
  frames.onFrame({
    type: "event",
    event: event(1, "user_message", { text: "first", commandId: id }),
  });
  await settle();
  frames.onFrame({
    type: "snapshot",
    reset: true,
    page: { events: [], hasMore: false, beforeCursor: null },
  });
  await settle();
  assert.equal(h.render().optimistic.length, 0);
  const second = await h.render().queueSend("second");
  frames.onFrame({ type: "commandResult", commandId: second, ok: true });
  await settle();
  assert.equal(h.render().optimistic.length, 0);
  assert.equal((await h.store.load("a")).pending.length, 0);
  h.unmount();
});
test("a send persisted during navigation remains with its original conversation and cannot drive the replacement stream", async () => {
  const h = fixture();
  h.render();
  await settle();
  let release;
  h.hold(
    new Promise((resolve) => {
      release = resolve;
    }),
  );
  const sending = h.render().queueSend("original");
  await settle();
  h.render(thread("b"));
  await settle();
  release();
  await sending;
  await settle();
  assert.equal(h.commands.length, 0);
  assert.equal(
    (await h.store.load("a")).pending[0].command.message,
    "original",
  );
  assert.equal(h.render().optimistic.length, 0);
  h.unmount();
});
/** The streams opened for chat `agentId`, the screen's and the courier's, in order. */
const streamsFor = (h, agentId) => h.connections.filter((connection) => connection.key.agentId === agentId);
test("a message queued behind a turn still goes to the desktop after the person moves to another chat", async () => {
  const h = fixture();
  h.render();
  await settle();
  const id = await h.render().queueSend("after this turn");
  h.render(thread("b"));
  await settle();
  const [screen, carried] = streamsFor(h, "a");
  assert.equal(screen.closed, true);
  assert.ok(carried, "a stream goes on offering the queued message");
  assert.deepEqual(
    carried.options.pendingSends.map((item) => [item.commandId, item.command.message]),
    [[id, "after this turn"]],
  );
  carried.handlers.onFrame({
    type: "event",
    event: event(1, "user_message", { text: "after this turn", commandId: id }),
  });
  await settle();
  assert.equal((await h.store.load("a")).pending.length, 0);
  assert.equal(carried.closed, true, "it closes once everything it carried is delivered");
  h.unmount();
});
test("opening the chat again takes its queued messages back from the stream carrying them", async () => {
  const h = fixture();
  h.render();
  await settle();
  const id = await h.render().queueSend("queued");
  h.render(thread("b"));
  await settle();
  h.render(thread("a"));
  await settle();
  const [, carried, reopened] = streamsFor(h, "a");
  assert.equal(carried.closed, true);
  assert.deepEqual(reopened.options.pendingSends.map((item) => item.commandId), [id]);
  assert.equal(reopened.closed, false);
  h.unmount();
});
test("a message the desktop refuses after its chat closed waits in the cache for the chat's screen", async () => {
  const h = fixture();
  h.render();
  await settle();
  const id = await h.render().queueSend("refused");
  h.render(thread("b"));
  await settle();
  const [, carried] = streamsFor(h, "a");
  carried.handlers.onFrame({ type: "commandResult", commandId: id, ok: false, message: "This chat has stopped." });
  await settle();
  assert.equal(carried.closed, true);
  assert.deepEqual((await h.store.load("a")).pending.map((item) => [item.commandId, item.failed]), [[id, "This chat has stopped."]]);
  h.unmount();
});
test("a comment for a chat that no screen has open is kept with its unsent messages and goes by itself", async () => {
  const h = fixture();
  await h.sendToClosedChat("Make this green", "b");
  await settle();
  const [carried] = streamsFor(h, "b");
  const [sent] = carried.options.pendingSends;
  assert.equal(sent.command.message, "Make this green");
  assert.equal((await h.store.load("b")).pending.length, 1);
  carried.handlers.onFrame({ type: "commandResult", commandId: sent.commandId, ok: false, message: "This chat has stopped." });
  await settle();
  // Its screen says so when it is next opened.
  assert.equal((await h.store.load("b")).pending[0].failed, "This chat has stopped.");
  assert.equal(carried.closed, true);
});
test("a message whose chat was left as it went keeps its photos, its steer and the request it declines", async () => {
  const h = fixture();
  await h.sendToClosedChat("Into the turn", "b", ["photo"], { steer: true });
  await h.sendToClosedChat("Not that one", "b", [], { declines: "approval-1" });
  await h.sendToClosedChat("After it", "b", [], { steer: false });
  assert.deepEqual(
    (await h.store.load("b")).pending.map(({ command }) => [command.message, command.uploadIds.length, command.steer, command.declines]),
    [["Into the turn", 1, true, undefined], ["Not that one", 0, true, "approval-1"], ["After it", 0, undefined, undefined]],
  );
  h.unmount();
});
test("a chat closed with nothing queued opens no stream behind it", async () => {
  const h = fixture();
  h.render();
  await settle();
  h.render(thread("b"));
  await settle();
  assert.equal(streamsFor(h, "a").length, 1);
  h.unmount();
});
test("the chat's title summary the desktop writes during the first turn is read when the turn ends", async () => {
  const h = fixture();
  let reads = 0;
  h.list(async () => {
    reads++;
    return [{ ...thread(), chatTitle: "Fix the flaky pairing test" }];
  });
  h.render();
  await settle();
  assert.equal(h.render().listedTitle, null);
  h.connections[0].handlers.onFrame({ type: "event", event: event(1, "turn_completed") });
  await settle();
  assert.equal(reads, 1);
  assert.equal(h.render().listedTitle, "Fix the flaky pairing test");
  h.render(thread("b"));
  await settle();
  assert.equal(h.render().listedTitle, null, "another chat does not wear it");
  h.unmount();
});
test("late metadata responses cannot overwrite the newly selected conversation", async () => {
  const h = fixture();
  h.render();
  await settle();
  let release;
  h.list(
    () =>
      new Promise((resolve) => {
        release = resolve;
      }),
  );
  h.connections[0].handlers.onFrame({
    type: "event",
    event: event(1, "session_started"),
  });
  h.render(thread("b"));
  await settle();
  release([{ ...thread(), title: "stale metadata" }]);
  await settle();
  assert.equal(h.render().effectiveThread.agentId, "b");
  h.unmount();
});
test("an unavailable conversation keeps the desktop's reason and retries on request", async () => {
  const h = fixture();
  h.render();
  await settle();
  h.connections[0].handlers.onState("unavailable", "Can’t open this chat right now.");
  let view = h.render();
  assert.equal(view.state, "unavailable");
  assert.equal(view.notice, "Can’t open this chat right now.");
  view.retry();
  assert.equal(h.connections[0].retried, 1);
  assert.equal(h.render().notice, "");
  h.unmount();
});
test("an oversized message is refused before it is persisted or queued", async () => {
  const h = fixture();
  h.render();
  await settle();
  await assert.rejects(h.render().queueSend("x".repeat(200_001)), /most you can send is 200,000/);
  assert.equal(h.commands.length, 0);
  assert.equal(await h.store.load("a"), null);
  assert.equal(h.render().optimistic.length, 0);
  h.unmount();
});
test("a refused send is shown as failed with its reason until the person removes it", async () => {
  const h = fixture();
  h.render();
  await settle();
  const id = await h.render().queueSend("hello");
  h.connections[0].handlers.onFrame({ type: "commandResult", commandId: id, ok: false, code: "too_large" });
  await settle();
  let view = h.render();
  assert.equal(view.optimistic.length, 1);
  assert.equal(view.optimistic[0].failed, "This message is too large for the desktop.");
  assert.equal(view.notice, "", "said once, under the message");
  assert.equal(view.queued.length, 0);
  assert.equal(
    (await h.store.load("a")).pending[0].failed,
    "This message is too large for the desktop.",
    "kept with why, so leaving the chat does not lose the words",
  );
  view.dismissFailed(id);
  await settle();
  assert.equal(h.render().optimistic.length, 0);
  assert.equal((await h.store.load("a")).pending.length, 0);
  h.unmount();
});
test("a refused send is still there when its chat is opened again, is not offered by itself, and goes again once under an id of its own", async () => {
  const h = fixture();
  h.render();
  await settle();
  const id = await h.render().queueSend("hello", ["photo"]);
  h.connections[0].handlers.onFrame({ type: "commandResult", commandId: id, ok: false, message: "Turned away." });
  await settle();
  h.render(thread("b"));
  await settle();
  h.render(thread("a"));
  await settle();
  const again = h.connections.at(-1);
  assert.deepEqual(plain(again.options.pendingSends), [], "never offered without asking");
  const view = h.render();
  assert.deepEqual(plain(view.optimistic.map((item) => [item.text, item.uploads, item.failed])), [["hello", ["photo"], "Turned away."]]);
  assert.deepEqual(plain(view.queued), []);
  const sent = h.commands.length;
  await Promise.all([view.sendAgain(id), view.sendAgain(id)]);
  await settle();
  assert.equal(h.commands.length, sent + 1, "a double tap sends one message");
  assert.notEqual(h.commands.at(-1).id, id);
  assert.deepEqual(plain(h.commands.at(-1).command.uploadIds), ["photo"]);
  assert.deepEqual(plain(h.render().optimistic.map((item) => item.failed ?? null)), [null]);
  h.unmount();
});
test("refused messages take no place from the ones on their way, and have a limit and words of their own", async () => {
  const h = fixture();
  h.render();
  await settle();
  const refuse = async () => {
    const id = await h.render().queueSend("hello");
    h.connections[0].handlers.onFrame({ type: "commandResult", commandId: id, ok: false, message: "Turned away." });
    await settle();
    return id;
  };
  // One waits all along, so that the refused ones reach the limit beside it.
  await h.render().queueSend("waiting");
  const ids = [];
  for (let i = 0; i < MAX_FAILED_SENDS; i++) ids.push(await refuse());
  await assert.rejects(h.render().queueSend("one more"), /weren’t sent/u);
  await h.render().sendAgain(ids[0]);
  await settle();
  assert.equal(h.commands.at(-1).command.message, "hello", "one of them can still go again");
  await h.render().queueSend("one more");
  assert.equal((await h.store.load("a")).pending.length, MAX_FAILED_SENDS + 2);
  h.unmount();
});
const snapshotFrame = (events, generation, reset = true) => ({
  type: "snapshot",
  ...(reset ? { reset: true } : {}),
  generation,
  page: { events, hasMore: false, beforeCursor: null },
});
test("the fence's generation and cursor are cached and a reopened conversation resumes from them", async () => {
  const h = fixture();
  h.render();
  await settle();
  const frames = h.connections[0].handlers;
  frames.onFrame(snapshotFrame([event(2, "user_message", { text: "hi" }), event(3, "turn_completed")], "gen-1"));
  frames.onFrame({ type: "synchronized", seq: 3, generation: "gen-1" });
  await settle();
  assert.equal(await h.store.load("a"), null, "the write waits for the screen to draw what came");
  await drawn();
  let cached = await h.store.load("a");
  assert.equal(cached.lastSeq, 3);
  assert.equal(cached.generation, "gen-1");
  frames.onFrame({ type: "event", event: event(9, "content_delta", { text: "after a gap" }) });
  await settle();
  cached = await h.store.load("a");
  assert.equal(cached.lastSeq, 9, "a gap in sequence numbers is simply the next position");
  h.render(thread("b"));
  await settle();
  h.render(thread("a"));
  await settle();
  const reopened = h.connections.at(-1);
  assert.equal(reopened.key.agentId, "a");
  assert.equal(reopened.seq, 9);
  assert.equal(reopened.options.generation, "gen-1");
  const view = h.render();
  assert.deepEqual({ ...view.page }, { hasMore: true, beforeCursor: 2 }, "older turns stay reachable without a snapshot");
  assert.ok(view.rows.length > 0, "cached events render before the desktop answers");
  h.unmount();
});
test("a cursor cached with no events is not resumed from, so a long chat is read whole and not drawn empty", async () => {
  const h = fixture();
  // The disk holds the place the chat had reached and none of its events.
  await h.store.update("a", () => ({ lastSeq: 3188, generation: "gen-1", events: [], pending: [] }));
  h.render();
  await settle();
  const opened = h.connections.at(-1);
  assert.equal(opened.seq, 0, "the chat is asked for from its start");
  assert.equal(opened.options.generation, undefined, "with no generation to resume in");
  h.unmount();
});
test("a reset from a new log generation drops the cached transcript and cursor", async () => {
  const h = fixture();
  h.render();
  await settle();
  const frames = h.connections[0].handlers;
  frames.onFrame(snapshotFrame([event(40, "user_message", { text: "old log" })], "gen-1"));
  frames.onFrame({ type: "synchronized", seq: 40, generation: "gen-1" });
  await settle();
  frames.onFrame(snapshotFrame([event(1, "user_message", { text: "new log" })], "gen-2"));
  frames.onFrame({ type: "synchronized", seq: 1, generation: "gen-2" });
  await drawn();
  const cached = await h.store.load("a");
  assert.deepEqual(cached.events.map((item) => item.payload.text), ["new log"]);
  assert.equal(cached.lastSeq, 1);
  assert.equal(cached.generation, "gen-2");
  h.unmount();
});

test("a model switch goes out as setModel, and the thread names the new model only once the desktop accepts it", async () => {
  const h = fixture();
  let listed = 0;
  h.list(async () => {
    listed++;
    return [{ ...thread(), modelId: "model-b" }];
  });
  h.render({ ...thread(), modelId: "model-a" });
  await settle();
  const switching = h.render().setModel("model-b");
  const sent = h.commands.at(-1);
  // Built in the hook's own realm, so compared by value rather than prototype.
  assert.equal(JSON.stringify(sent.command), JSON.stringify({ kind: "setModel", modelId: "model-b" }));
  assert.equal(h.render().effectiveThread.modelId, "model-a");
  h.connections[0].handlers.onFrame({
    type: "commandResult",
    commandId: sent.id,
    ok: true,
    notice: "The new model starts with your next message.",
  });
  assert.equal(
    JSON.stringify(await switching),
    JSON.stringify({ ok: true, notice: "The new model starts with your next message." }),
  );
  await settle();
  assert.equal(h.render().effectiveThread.modelId, "model-b");
  assert.equal(listed, 1, "the list is read again to confirm the model");
  h.unmount();
});
test("a model of another agent goes out with that agent's CLI, and the list says which agent has the chat", async () => {
  const h = fixture();
  h.list(async () => [{ ...thread(), providerId: "codex-agent", modelId: "gpt-6" }]);
  h.render({ ...thread(), modelId: "model-a" });
  await settle();
  const switching = h.render().setModel("gpt-6", "codex");
  const sent = h.commands.at(-1);
  assert.equal(JSON.stringify(sent.command), JSON.stringify({ kind: "setModel", modelId: "gpt-6", cli: "codex" }));
  h.connections[0].handlers.onFrame({ type: "commandResult", commandId: sent.id, ok: true });
  assert.equal((await switching).ok, true);
  await settle();
  assert.equal(h.render().effectiveThread.providerId, "codex-agent");
  h.unmount();
});
test("a refused model switch says why and leaves the model where it was", async () => {
  const h = fixture();
  h.render({ ...thread(), modelId: "model-a" });
  await settle();
  const switching = h.render().setModel("elsewhere");
  h.connections[0].handlers.onFrame({
    type: "commandResult",
    commandId: h.commands.at(-1).id,
    ok: false,
    code: "unsupported_model",
  });
  const result = await switching;
  assert.equal(result.ok, false);
  assert.match(result.message, /That model isn’t available for this chat on the desktop\./);
  assert.equal(h.render().effectiveThread.modelId, "model-a");
  assert.equal(h.render().notice, "", "the refusal belongs to the model control, not the banner");
  h.unmount();
});
test("a model switch still unanswered when the link drops settles as unconfirmed", async () => {
  const h = fixture();
  h.render({ ...thread(), modelId: "model-a" });
  await settle();
  const switching = h.render().setModel("model-b");
  h.connections[0].handlers.onState("offline", "Desktop is unavailable.");
  const result = await switching;
  assert.equal(result.ok, false);
  assert.match(result.message, /The desktop disconnected, so the model may not have changed\./);
  h.unmount();
});
test("a permission change goes out as setPermissionPreset, and the thread takes it only once the desktop accepts it", async () => {
  const h = fixture();
  h.render({ ...thread(), permissionPreset: "none" });
  await settle();
  const changing = h.render().setPermissionPreset("bypass");
  const sent = h.commands.at(-1);
  assert.equal(JSON.stringify(sent.command), JSON.stringify({ kind: "setPermissionPreset", preset: "bypass" }));
  assert.equal(h.render().effectiveThread.permissionPreset, "none");
  h.connections[0].handlers.onFrame({ type: "commandResult", commandId: sent.id, ok: true });
  assert.equal((await changing).ok, true);
  assert.equal(h.render().effectiveThread.permissionPreset, "bypass");
  const refused = h.render().setPermissionPreset("none");
  h.connections[0].handlers.onFrame({ type: "commandResult", commandId: h.commands.at(-1).id, ok: false });
  const result = await refused;
  assert.equal(result.ok, false);
  assert.match(result.message, /The desktop didn’t accept the permission change\./);
  assert.equal(h.render().effectiveThread.permissionPreset, "bypass");
  const lost = h.render().setPermissionPreset("none");
  h.connections[0].handlers.onState("offline", "Desktop is unavailable.");
  assert.match((await lost).message, /permissions may not have changed/);
  h.unmount();
});

test("an answer to a request whose session the desktop lost says the request ended with it", async () => {
  const h = fixture();
  h.render();
  await settle();
  h.render().command({ kind: "resolveApproval", requestId: "req-1", decision: "once" });
  const sent = h.commands.at(-1);
  h.connections[0].handlers.onFrame({
    type: "commandResult",
    commandId: sent.id,
    ok: false,
    code: "unavailable",
    message: "Conversation session is invalid.",
  });
  await settle();
  assert.match(h.render().actionErrors["req-1"], /BuildDog restarted, so this request is gone/);
  h.unmount();
});

// A refused request said its bare code ("unavailable", "not_found") where the
// person looked for why Load earlier, a step's detail or a diff failed.
test("a refused request says the desktop's words, or what its code means", async () => {
  const h = fixture();
  const chat = h.render();
  await settle();
  const connection = h.connections[0];
  // The client refuses a read as a `StudioError`: a code, and the desktop's words where it gave some.
  const refused = (code, message = "") => Object.assign(new Error(message), { code });
  connection.reads = () => Promise.reject(refused("unavailable", "That turn has no checkpoint."));
  await assert.rejects(chat.request({ type: "getTurnDiff", turnSeq: 4 }), { message: "That turn has no checkpoint." });
  connection.reads = () => Promise.reject(refused("busy"));
  await assert.rejects(chat.request({ type: "getTurnDiff", turnSeq: 4 }), { message: "The desktop is busy. Try again in a moment." });
  connection.reads = () => Promise.reject(refused("unavailable"));
  await assert.rejects(chat.request({ type: "getTurnDiff", turnSeq: 4 }), { message: "The desktop couldn’t do that. Try again." });
  h.unmount();
});
test("a message with line or paragraph separators goes as one send with plain line breaks", async () => {
  const h = fixture();
  h.render();
  await settle();
  const id = await h.render().queueSend("First stretch.\u2029Second stretch.\r\nThird.\u2028Fourth.");
  const sends = h.commands.filter((item) => item.command.kind === "send");
  assert.equal(sends.length, 1, "one send, not one per line");
  assert.equal(sends[0].id, id);
  assert.equal(sends[0].command.message, "First stretch.\nSecond stretch.\nThird.\nFourth.");
  assert.equal(h.render().optimistic[0].text, "First stretch.\nSecond stretch.\nThird.\nFourth.");
  h.unmount();
});
test("streamed words are drawn together in one window, and a message lands the moment it arrives", async () => {
  const h = fixture();
  h.render();
  await settle();
  const frames = h.connections[0].handlers;
  frames.onFrame(snapshotFrame([event(1, "user_message", { text: "hi" }), event(2, "turn_started", { turnId: "t" })], "gen-1"));
  await settle();
  const said = () =>
    h
      .render()
      .rows.filter((row) => row.kind === "message" && row.role === "assistant")
      .map((row) => row.text)
      .join("");
  frames.onFrame({ type: "event", event: event(3, "content_delta", { turnId: "t", text: "one " }) });
  frames.onFrame({ type: "event", event: event(4, "content_delta", { turnId: "t", text: "two" }) });
  assert.equal(said(), "", "a delta waits for the rest of its window");
  await new Promise((resolve) => setTimeout(resolve, 80));
  assert.equal(said(), "one two", "the window's deltas are drawn in one pass");
  frames.onFrame({ type: "event", event: event(5, "content_delta", { turnId: "t", text: "!" }) });
  frames.onFrame({ type: "event", event: event(6, "turn_completed", { turnId: "t" }) });
  assert.equal(said(), "one two!", "an event that is not a delta draws at once, with the deltas before it");
  h.unmount();
});
test("a streaming reply is written once per window, and leaving the chat writes what was waiting", async () => {
  const h = fixture();
  h.render();
  await settle();
  const frames = h.connections[0].handlers;
  frames.onFrame(snapshotFrame([event(1, "user_message", { text: "hi" }), event(2, "turn_started", { turnId: "t" })], "gen-1"));
  await drawn();
  const delta = (seq, text) => frames.onFrame({ type: "event", event: event(seq, "content_delta", { turnId: "t", text }) });
  delta(3, "one ");
  await settle();
  assert.equal((await h.store.load("a")).lastSeq, 3, "the first delta after a quiet spell is written at once");
  delta(4, "two ");
  delta(5, "three");
  await settle();
  assert.equal((await h.store.load("a")).lastSeq, 3, "the deltas inside the window wait");
  h.render(thread("b"));
  await settle();
  const cached = await h.store.load("a");
  assert.equal(cached.lastSeq, 5, "leaving the chat writes the newest log");
  assert.equal(
    cached.events.filter((item) => item.type === "content_delta").map((item) => item.payload.text).join(""),
    "one two three",
  );
  h.unmount();
});
test("a snapshot is written once the screen has drawn it, and leaving first still writes it with its receipts", async () => {
  const h = fixture();
  h.render();
  await settle();
  const frames = h.connections[0].handlers;
  frames.onFrame({ type: "synchronized", seq: 0, generation: "gen-1" });
  await drawn();
  const id = await h.render().queueSend("hello");
  frames.onFrame(snapshotFrame([event(1, "user_message", { text: "hello", commandId: id })], "gen-1"));
  await settle();
  let cached = await h.store.load("a");
  assert.equal(cached.events.length, 0, "nothing is written while the snapshot is drawn");
  assert.equal(cached.pending.length, 1);
  h.unmount();
  await settle();
  await settle();
  cached = await h.store.load("a");
  assert.equal(cached.lastSeq, 1, "leaving the chat writes the snapshot that waited");
  assert.equal(cached.pending.length, 0, "and the receipt that waited with it");
});
test("a chat given in place of another draws as itself on its first render, with nothing kept from the one before", async () => {
  const h = fixture();
  const said = (view) => view.rows.flatMap((row) => (typeof row.text === "string" ? [row.text] : []));
  h.render(thread("b"));
  await settle();
  h.connections.at(-1).handlers.onFrame(snapshotFrame([event(1, "user_message", { text: "in b" })], "gen-b"));
  await settle();
  h.render(thread("a"));
  await settle();
  const a = h.connections.at(-1).handlers;
  a.onFrame(snapshotFrame([event(1, "user_message", { text: "in a" })], "gen-a"));
  a.onState("live");
  await settle();
  assert.equal(h.render().state, "live");
  const opened = h.connections.length;
  // The first render for b, before any effect has run.
  const view = h.render(thread("b"));
  assert.deepEqual(said(view), ["in b"]);
  assert.equal(view.state, "connecting");
  assert.equal(view.effectiveThread.agentId, "b");
  assert.equal(h.connections.length, opened + 1);
  // A change to the thread's phase is not another chat, and does not open it again.
  h.render({ ...thread("b"), phase: "running" });
  assert.equal(h.connections.length, opened + 1);
  h.unmount();
});
test("a snapshot that replays sessions the chat's listed row already covers reads no list, and a newer one does", async () => {
  const h = fixture();
  let reads = 0;
  h.list(async () => {
    reads++;
    return [thread()];
  });
  h.render({ ...thread(), lastSeq: 2 });
  await settle();
  const frames = h.connections[0].handlers;
  frames.onFrame(snapshotFrame([event(1, "session_started"), event(2, "user_message", { text: "hi" })], "gen-1"));
  await settle();
  assert.equal(reads, 0);
  frames.onFrame(snapshotFrame([event(3, "session_updated")], "gen-1", false));
  await settle();
  assert.equal(reads, 1);
  h.unmount();
});
test("a turn's end is written at once, with the deltas waiting before it", async () => {
  const h = fixture();
  h.render();
  await settle();
  const frames = h.connections[0].handlers;
  frames.onFrame(snapshotFrame([event(1, "turn_started", { turnId: "t" })], "gen-1"));
  await settle();
  frames.onFrame({ type: "event", event: event(2, "content_delta", { turnId: "t", text: "a" }) });
  frames.onFrame({ type: "event", event: event(3, "content_delta", { turnId: "t", text: "b" }) });
  frames.onFrame({ type: "event", event: event(4, "turn_completed", { turnId: "t" }) });
  await settle();
  await settle();
  assert.equal((await h.store.load("a")).lastSeq, 4);
  h.unmount();
});

// ── Messages the desktop holds (`conversation-queued-sends`) ─────────────────
/** Out of the hook's realm, so deepEqual compares values, not prototypes. */
const plain = (value) => JSON.parse(JSON.stringify(value));
/** A send as the desktop is offered it, less when it was written, which every send says. */
const words = (command) => {
  const { composedAt, ...rest } = plain(command);
  assert.equal(typeof composedAt, "number", "a send says when it was written");
  return rest;
};
const holding =() => fixture({ capabilities: ["conversations", "conversation-queued-sends"] });
/** A turn running on the screen's stream, as the desktop would show it. */
async function runTurn(h) {
  const frames = h.connections.at(-1).handlers;
  frames.onFrame({ type: "event", event: event(1, "user_message", { text: "go", turnId: "t1" }) });
  frames.onFrame({ type: "event", event: event(2, "turn_started", { turnId: "t1" }) });
  await settle();
  return frames;
}
test("behind a running turn, a desktop that holds messages is handed the message as queue, without uploads", async () => {
  const h = holding();
  h.render();
  await settle();
  const frames = await runTurn(h);
  const id = await h.render().queueSend("draft the phone side");
  assert.deepEqual(words(h.commands.at(-1).command), { kind: "send", message: "draft the phone side", queue: true });
  let chat = h.render();
  assert.deepEqual(plain(chat.handing), [{ commandId: id, text: "draft the phone side" }]);
  assert.deepEqual(plain(chat.queued), [], "the phone holds nothing");
  assert.equal(chat.optimistic.length, 1, "kept until the desktop answers, drawn in the queued bubble");
  assert.deepEqual(
    plain((await h.store.load("a")).pending.map((item) => [item.command.queue, item.heldAfter])),
    [[true, 2]],
    "kept on disk until answered, with the cursor it was queued at (after the turn's two events)",
  );
  // The desktop lists it, then answers.
  frames.onFrame({ type: "queued", key: { workspaceId: "w", agentId: "a" }, messages: [{ id: "q1", text: "draft the phone side", createdAt: 3 }] });
  chat = h.render();
  assert.deepEqual(chat.desktopHeld.map((message) => message.id), ["q1"]);
  assert.deepEqual(plain(chat.handing), [], "drawn from the desktop's list alone");
  assert.equal(chat.optimistic.length, 0);
  frames.onFrame({ type: "commandResult", commandId: id, ok: true });
  await settle();
  assert.equal((await h.store.load("a")).pending.length, 0, "the desktop's now: never offered by this phone again");
  // Sent when the turn ended: the desktop's list empties.
  frames.onFrame({ type: "queued", key: { workspaceId: "w", agentId: "a" }, messages: [] });
  assert.deepEqual(plain(h.render().desktopHeld), []);
  h.unmount();
});
test("a message with pictures, or with no turn running, or behind one the phone holds, is not handed over", async () => {
  const h = holding();
  h.render();
  await settle();
  await h.render().queueSend("idle");
  assert.deepEqual(words(h.commands.at(-1).command), { kind: "send", message: "idle", uploadIds: [] });
  await runTurn(h);
  await h.render().queueSend("with a picture", ["upload-1"]);
  assert.deepEqual(words(h.commands.at(-1).command), { kind: "send", message: "with a picture", uploadIds: ["upload-1"] });
  await h.render().queueSend("after the picture");
  assert.equal(h.commands.at(-1).command.queue, undefined, "kept in order behind the phone's own");
  assert.deepEqual(plain(h.render().queued.map((item) => item.text)), ["idle", "with a picture", "after the picture"]);
  h.unmount();
});
test("a desktop without the capability keeps the phone-held queue exactly as before", async () => {
  const h = fixture();
  h.render();
  await settle();
  // The stream reads what the desktop holds from its welcome; the screen offers no hand-over.
  assert.equal(h.render().holdsQueued, false);
  await runTurn(h);
  await h.render().queueSend("phone held");
  assert.deepEqual(words(h.commands.at(-1).command), { kind: "send", message: "phone held", uploadIds: [] });
  assert.deepEqual(plain(h.render().queued.map((item) => item.text)), ["phone held"]);
  assert.deepEqual(plain(h.render().handing), []);
  h.unmount();
});
test("taking a held message back sends cancelQueued and says the desktop's reason when it is already on its way", async () => {
  const h = holding();
  h.render();
  await settle();
  const frames = await runTurn(h);
  const given = h.render().cancelHeld("q1");
  const first = h.commands.at(-1);
  assert.deepEqual(plain(first.command), { kind: "cancelQueued", queuedId: "q1" });
  frames.onFrame({ type: "commandResult", commandId: first.id, ok: true });
  assert.deepEqual(plain(await given), { ok: true });
  const refused = h.render().cancelHeld("q2");
  const second = h.commands.at(-1);
  frames.onFrame({ type: "commandResult", commandId: second.id, ok: false, message: "That message is already being sent." });
  assert.deepEqual(plain(await refused), { ok: false, message: "That message is already being sent." });
  assert.equal(h.render().notice, "", "said where the person asked, not as the chat's notice");
  h.unmount();
});
test("a held message is sent now and moved by the id the desktop's list gives it", async () => {
  const h = holding();
  h.render();
  await settle();
  const frames = await runTurn(h);
  const sent = h.render().sendHeldNow("q2");
  assert.deepEqual(plain(h.commands.at(-1).command), { kind: "sendQueuedNow", queuedId: "q2" });
  frames.onFrame({ type: "commandResult", commandId: h.commands.at(-1).id, ok: false, message: "Answer the agent first, then send this message." });
  assert.deepEqual(plain(await sent), { ok: false, message: "Answer the agent first, then send this message." });
  const moved = h.render().moveHeld("q2", { beforeId: "q1" });
  assert.deepEqual(plain(h.commands.at(-1).command), { kind: "moveQueued", queuedId: "q2", beforeId: "q1" });
  frames.onFrame({ type: "commandResult", commandId: h.commands.at(-1).id, ok: true });
  assert.deepEqual(plain(await moved), { ok: true });
  const resumed = h.render().resumeHeld();
  assert.deepEqual(plain(h.commands.at(-1).command), { kind: "resumeQueued" });
  frames.onFrame({ type: "commandResult", commandId: h.commands.at(-1).id, ok: true });
  assert.deepEqual(plain(await resumed), { ok: true });
  h.unmount();
});
test("a message written after the turn ended goes behind what the desktop still holds", async () => {
  const h = holding();
  h.render();
  await settle();
  const frames = h.connections[0].handlers;
  await h.render().queueSend("goes at once");
  await settle();
  assert.equal(h.commands.at(-1).command.queue, undefined);
  h.render();
  frames.onFrame({ type: "commandResult", commandId: h.commands.at(-1).id, ok: true });
  frames.onFrame({ type: "queued", key: { workspaceId: "w", agentId: "a" }, messages: [{ id: "q1", text: "First", createdAt: 1 }] });
  await settle();
  h.render();
  await h.render().queueSend("Second");
  await settle();
  assert.equal(h.commands.at(-1).command.queue, true);
  h.unmount();
});
/** A desktop that stops one agent by itself, paired with the given scopes. */
const stoppingAgents = (scopes = ["conversation:read", "conversation:operate"]) =>
  fixture({ capabilities: ["conversations", "conversation-stop-subagent"], scopes });
/** An agent the turn sent off, running, as the desktop's events show it. */
async function runAgent(h, frames) {
  frames.onFrame({
    type: "event",
    event: event(3, "tool_started", { turnId: "t1", toolUseId: "toolu_agent", name: "Agent", subagentLane: true, input: { description: "Restyle the boxes" } }),
  });
  await settle();
}
test("an agent's box sends messageSubagent by its lane, and a refusal comes back in words", async () => {
  const h = fixture({
    capabilities: ["conversations", "conversation-agent-message"],
    scopes: ["conversation:read", "conversation:operate"],
  });
  h.render();
  await settle();
  assert.equal(h.render().messagesAgents, true);
  const frames = await runTurn(h);
  await runAgent(h, frames);
  const asked = h.render().messageAgent("toolu_agent", "Check the e2e too");
  const sent = h.commands.at(-1);
  assert.deepEqual(plain(sent.command), { kind: "messageSubagent", toolUseId: "toolu_agent", message: "Check the e2e too" });
  frames.onFrame({ type: "commandResult", commandId: sent.id, ok: true });
  assert.deepEqual(plain(await asked), { ok: true });
  const refused = h.render().messageAgent("toolu_agent", "Again");
  frames.onFrame({ type: "commandResult", commandId: h.commands.at(-1).id, ok: false, message: "It went wrong." });
  assert.deepEqual(plain(await refused), { ok: false, message: "It went wrong." });
});
test("a desktop that does not take the command offers no agent a box", async () => {
  const h = stoppingAgents();
  h.render();
  await settle();
  assert.equal(h.render().messagesAgents, false);
});
test("an agent's Stop sends stopSubagent by its lane, and says Stopping until the agent reports its end", async () => {
  const h = stoppingAgents();
  h.render();
  await settle();
  assert.equal(h.render().stopsAgents, true);
  const frames = await runTurn(h);
  await runAgent(h, frames);
  const asked = h.render().stopAgent("toolu_agent");
  const sent = h.commands.at(-1);
  assert.deepEqual(plain(sent.command), { kind: "stopSubagent", toolUseId: "toolu_agent" });
  assert.deepEqual([...h.render().stoppingAgentIds], ["toolu_agent"]);
  frames.onFrame({ type: "commandResult", commandId: sent.id, ok: true });
  assert.deepEqual(plain(await asked), { ok: true });
  assert.deepEqual([...h.render().stoppingAgentIds], ["toolu_agent"], "still stopping until the agent says it ended");
  assert.equal(h.commands.filter((item) => item.command.kind === "interrupt").length, 0, "the turn is not stopped");
  frames.onFrame({
    type: "event",
    event: event(4, "subagent_status", { toolUseId: "toolu_agent", taskId: "task_1", status: "stopped" }),
  });
  await settle();
  h.render();
  assert.deepEqual([...h.render().stoppingAgentIds], [], "ended, it is stopping no more");
  h.unmount();
});
test("a Stop the desktop refuses says why and offers the agent's Stop again", async () => {
  const h = stoppingAgents();
  h.render();
  await settle();
  const frames = await runTurn(h);
  await runAgent(h, frames);
  const asked = h.render().stopAgent("toolu_agent");
  const sent = h.commands.at(-1);
  frames.onFrame({ type: "commandResult", commandId: sent.id, ok: false, message: "That agent is no longer running." });
  assert.deepEqual(plain(await asked), { ok: false, message: "That agent is no longer running." });
  assert.deepEqual([...h.render().stoppingAgentIds], []);
  h.unmount();
});
test("a Stop still unanswered when the chat closes settles, and leaves nothing stopping", async () => {
  const h = stoppingAgents();
  h.render();
  await settle();
  const frames = await runTurn(h);
  await runAgent(h, frames);
  const asked = h.render().stopAgent("toolu_agent");
  h.unmount();
  assert.deepEqual(plain(await asked), { ok: false, message: "Chat closed." });
});
test("no agent's Stop from a desktop without the capability, or a pairing that may only follow", async () => {
  const older = fixture({ capabilities: ["conversations"], scopes: ["conversation:read", "conversation:operate"] });
  assert.equal(older.render().stopsAgents, false);
  older.unmount();
  const follower = stoppingAgents(["conversation:read"]);
  assert.equal(follower.render().stopsAgents, false);
  follower.unmount();
});
test("a hand-over the desktop refuses shows as not sent, with its reason", async () => {
  const h = holding();
  h.render();
  await settle();
  const frames = await runTurn(h);
  const id = await h.render().queueSend("one too many");
  frames.onFrame({ type: "commandResult", commandId: id, ok: false, message: "This chat’s queue is full." });
  await settle();
  const chat = h.render();
  assert.deepEqual(plain(chat.handing), []);
  assert.deepEqual(plain(chat.optimistic.map((item) => item.failed)), ["This chat’s queue is full."]);
  h.unmount();
});
// ── A message that waited while the phone was away ───────────────────────────
const HOUR = 3_600_000;
/** A chat whose cache holds one unsent message, written `ago` before now. */
async function cachedSend(h, ago, extra = {}) {
  const queuedAt = Date.now() - ago;
  await h.store.update("a", () => ({
    lastSeq: 0,
    events: [],
    pending: [
      {
        commandId: "X",
        command: { kind: "send", message: "run the migration", uploadIds: [], composedAt: queuedAt },
        queuedAt,
        ...extra,
      },
    ],
  }));
  return queuedAt;
}
test("a message cached a day ago is drawn as not sent when the chat opens, and Send now sends it confirmed", async () => {
  const h = fixture();
  const queuedAt = await cachedSend(h, 23 * HOUR);
  h.render();
  await settle();
  let chat = h.render();
  assert.deepEqual(
    plain(chat.optimistic.map((item) => [item.commandId, item.stale, item.queuedAt])),
    [["X", true, queuedAt]],
    "not sent, before the desktop is even asked",
  );
  assert.deepEqual(plain(chat.queued), [], "not drawn as waiting to go");
  assert.deepEqual(h.commands, []);
  await h.render().sendNow("X");
  assert.deepEqual(plain(h.commands), [
    {
      key: { workspaceId: "w", agentId: "a" },
      id: "X",
      command: { kind: "send", message: "run the migration", uploadIds: [], composedAt: queuedAt, confirmedStale: true },
    },
  ]);
  const [kept] = (await h.store.load("a")).pending;
  assert.equal(kept.stale, undefined);
  assert.equal(kept.command.confirmedStale, true, "kept confirmed, so a restart does not ask again");
  chat = h.render();
  assert.deepEqual(plain(chat.optimistic.map((item) => item.stale)), [false]);
  h.unmount();
});
test("Discard lets a message not sent go, from the screen and the cache", async () => {
  const h = fixture();
  await cachedSend(h, 23 * HOUR, { stale: true });
  h.render();
  await settle();
  await h.render().cancelQueued("X");
  assert.deepEqual(plain(h.render().optimistic), []);
  assert.deepEqual((await h.store.load("a")).pending, []);
  h.unmount();
});
test("what the stream says of a waiting send is drawn and kept: waiting on a turn, held by the desktop, not sent", async () => {
  const h = holding();
  h.render();
  await settle();
  const id = await h.render().queueSend("check the logs");
  const [entry] = (await h.store.load("a")).pending;
  assert.equal(typeof entry.queuedAt, "number", "kept with when it was written");
  assert.equal(entry.command.composedAt, entry.queuedAt);
  const handlers = h.connections[0].handlers;
  handlers.onSendWaiting(id);
  assert.deepEqual(plain(h.render().optimistic.map((item) => item.waiting)), [true]);
  const held = { kind: "send", message: "check the logs", composedAt: entry.queuedAt, queue: true };
  handlers.onSendHeld(id, held, 0);
  await settle();
  assert.deepEqual(plain(h.render().handing), [{ commandId: id, text: "check the logs" }], "on its way to the desktop's list");
  assert.deepEqual(plain((await h.store.load("a")).pending.map((item) => [item.command.queue, item.heldAfter])), [[true, 0]]);
  handlers.onSendStale(id);
  await settle();
  assert.deepEqual(plain(h.render().handing), []);
  assert.deepEqual(plain(h.render().optimistic.map((item) => item.stale)), [true]);
  assert.deepEqual(plain((await h.store.load("a")).pending.map((item) => item.stale)), [true], "still not sent after a restart");
  h.unmount();
});
test("an unanswered hand-over cached when the chat closed is carried as one, and reopened as one", async () => {
  const h = holding();
  h.render();
  await settle();
  await runTurn(h);
  const id = await h.render().queueSend("still on its way");
  h.render(thread("b"));
  await settle();
  const [, carried] = streamsFor(h, "a");
  assert.deepEqual(
    plain(carried.options.pendingSends.map((item) => [item.commandId, item.command.queue, item.heldAfter])),
    [[id, true, 2]],
    "carried with the cursor it was queued at, so the courier can tell it landed",
  );
  carried.handlers.onFrame({ type: "commandResult", commandId: id, ok: true });
  await settle();
  assert.equal(carried.closed, true);
  assert.equal((await h.store.load("a")).pending.length, 0);
  h.unmount();
});
const inBackground = (fields = {}) => ({ ...thread(), phase: "completed", backgroundWork: { agents: 1, monitors: 0 }, ...fields });
test("a chat whose turn ended with work in the background reads as working, never as a turn", async () => {
  const h = holding();
  h.list(async () => [inBackground()]);
  const chat = h.render(inBackground());
  await settle();
  assert.equal(chat.busy, true, "the working line shows");
  assert.equal(chat.inBackground, true);
  assert.equal(chat.turnBusy, false);
  assert.equal(h.connections[0].options.initiallyBusy, false, "the stream holds nothing back for it");
  h.unmount();
});
test("a message sent while an agent works in the background goes straight to the desktop", async () => {
  const h = holding();
  h.list(async () => [inBackground()]);
  h.render(inBackground());
  await settle();
  await h.render().queueSend("and the docs too");
  assert.deepEqual(words(h.commands.at(-1).command), { kind: "send", message: "and the docs too", uploadIds: [] });
  assert.deepEqual(plain(h.render().handing), [], "not handed to the desktop to hold behind a turn");
  h.unmount();
});
test("a chat from an older desktop, whose list names no background work, rests when its turn ends", async () => {
  const h = fixture();
  const chat = h.render({ ...thread(), phase: "completed" });
  await settle();
  assert.equal(chat.busy, false);
  assert.equal(chat.inBackground, false);
  h.unmount();
});
test("an agent's end reads the desktop's list again, and the chat stops working when nothing is left", async () => {
  const h = fixture();
  let reads = 0;
  let listedNow = [inBackground()];
  h.list(async () => {
    reads++;
    return listedNow;
  });
  h.render(inBackground());
  await settle();
  const frames = h.connections[0].handlers;
  frames.onFrame({ type: "event", event: event(1, "subagent_status", { toolUseId: "tool-1", status: "running", background: true }) });
  await settle();
  assert.equal(reads, 0, "an agent's progress is not a reason to read the list");
  listedNow = [{ ...thread(), phase: "completed" }];
  frames.onFrame({ type: "event", event: event(2, "subagent_status", { toolUseId: "tool-1", status: "completed", background: true }) });
  await settle();
  assert.equal(reads, 1);
  assert.equal(h.render().busy, false);
  assert.equal(h.render().inBackground, false);
  h.unmount();
});
test("a list read asked for while one is out is read again after it, so a late end is not missed", async () => {
  const h = fixture();
  const answers = [];
  h.list(() => new Promise((resolve) => answers.push(resolve)));
  h.render(inBackground());
  await settle();
  const frames = h.connections[0].handlers;
  frames.onFrame({ type: "event", event: event(1, "session_updated", { backgroundTasks: [] }) });
  frames.onFrame({ type: "event", event: event(2, "subagent_status", { toolUseId: "tool-1", status: "completed" }) });
  await settle();
  assert.equal(answers.length, 1, "one read at a time");
  answers[0]([inBackground()]);
  await settle();
  assert.equal(answers.length, 2, "the end that came while it was out is read for");
  answers[1]([{ ...thread(), phase: "completed" }]);
  await settle();
  assert.equal(h.render().inBackground, false);
  h.unmount();
});

// A write to the cache that fails is carried by the next one, so the chat
// says nothing about it unless the writes keep failing.
test("a cache write that fails now and then is never shown; writes that keep failing are, until one lands", async () => {
  let now = 1_000_000;
  let refusing = false;
  const h = fixture({ clock: () => now, refuseWrite: () => refusing });
  h.render();
  await settle();
  const frames = h.connections[0].handlers;
  let seq = 0;
  const step = async (seconds = 1) => {
    now += seconds * 1000;
    seq++;
    frames.onFrame({ type: "event", event: event(seq, "tool_started", { toolCallId: `c${seq}` }) });
    for (let i = 0; i < 5; i++) await settle();
    return h.render().notice;
  };
  // A burst of failures, then the disk answers again: nothing said.
  refusing = true;
  for (let i = 0; i < 4; i++) assert.equal(await step(0), "");
  refusing = false;
  assert.equal(await step(), "");
  // One failing write every few seconds between good ones: nothing said.
  for (let i = 0; i < 5; i++) {
    refusing = true;
    assert.equal(await step(10), "");
    refusing = false;
    assert.equal(await step(), "");
  }
  // Writes that keep failing, several of them over some seconds: said once.
  refusing = true;
  assert.equal(await step(), "");
  assert.equal(await step(), "");
  assert.equal(await step(), "");
  assert.equal(await step(3), "Couldn’t save this chat on the phone. It will load from the desktop next time you open it.");
  // Dismissed while they still fail, it does not come back.
  h.render().setNotice("");
  assert.equal(await step(), "");
  // The next write that lands puts the chat right, and the line goes.
  h.render().setNotice("Couldn’t save this chat on the phone. It will load from the desktop next time you open it.");
  refusing = false;
  assert.equal(await step(), "");
  // Another notice is never taken away by a write landing.
  h.render().setNotice("The desktop is busy. Try again in a moment.");
  assert.equal(await step(), "The desktop is busy. Try again in a moment.");
  const cached = await h.store.load("a");
  assert.equal(cached.lastSeq, seq, "the write that landed carried everything the failed ones held");
  h.unmount();
});

test("a send the desktop took stays acknowledged when the write carrying it fails", async () => {
  let refusing = false;
  const h = fixture({ refuseWrite: () => refusing });
  h.render();
  await settle();
  const id = await h.render().queueSend("first");
  assert.equal((await h.store.load("a")).pending.length, 1);
  const frames = h.connections[0].handlers;
  refusing = true;
  frames.onFrame({ type: "event", event: event(1, "user_message", { text: "first", commandId: id }) });
  for (let i = 0; i < 5; i++) await settle();
  assert.equal((await h.store.load("a")).pending.length, 1, "the failed write left the disk as it was");
  refusing = false;
  // The next write is an ordinary one, about nothing but the log.
  frames.onFrame({ type: "event", event: event(2, "turn_started", { turnId: "t" }) });
  for (let i = 0; i < 5; i++) await settle();
  assert.deepEqual((await h.store.load("a")).pending, [], "it carried the acknowledgment the failed one lost");
  h.unmount();
});

test("an older page from the desktop is held to what a frame's events are before it is drawn or cached", async () => {
  const h = fixture();
  h.render();
  await settle();
  const frames = h.connections[0].handlers;
  frames.onFrame({
    type: "snapshot",
    reset: true,
    page: { events: [event(5, "user_message", { text: "later" })], hasMore: true, beforeCursor: 5 },
  });
  await settle();
  const connection = h.connections[0];
  connection.reads = async () => ({
    ok: true,
    page: {
      events: [event(1, "user_message", { text: "earlier" }), { ...event(2, "content_delta"), createdAt: 1.5 }, { id: "", type: "x" }],
      hasMore: false,
      beforeCursor: null,
    },
  });
  await h.render().loadEarlier();
  for (let i = 0; i < 5; i++) await settle();
  const cached = await h.store.load("a");
  // A clock is any instant at or after the epoch; an event with no id is no event.
  assert.deepEqual(cached.events.map((item) => item.id), ["e1", "e2", "e5"]);
  assert.equal(h.render().notice, "");
  h.unmount();
});

test("a second tap on Load earlier messages asks once, and the button is busy until the page is there", async () => {
  const h = fixture();
  h.render();
  await settle();
  h.connections[0].handlers.onFrame({ type: "snapshot", page: { events: [event(5, "user_message", { text: "hi" })], hasMore: true, beforeCursor: 5 } });
  const asked = [];
  let answer;
  h.connections[0].reads = (input) => {
    asked.push(input);
    return new Promise((resolve) => (answer = resolve));
  };
  const view = h.render();
  const first = view.loadEarlier();
  await view.loadEarlier();
  assert.equal(asked.length, 1);
  assert.equal(h.render().loadingEarlier, true);
  answer({ ok: true, page: { events: [event(1, "user_message", { text: "older" })], hasMore: false, beforeCursor: null } });
  await first;
  assert.equal(h.render().loadingEarlier, false);
  h.unmount();
});
