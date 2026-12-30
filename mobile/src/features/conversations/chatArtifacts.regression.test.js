const assert = require("node:assert/strict");
const { mock, test } = require("node:test");
const build = "../../../.mobile-test-build/mobile/src";
const {
  ARTIFACTS_LINGER_MS,
  artifactCitation,
  artifactLinkTarget,
  createChatArtifacts,
  findArtifactOwner,
  findPressedChat,
  knownArtifacts,
  onKnownArtifacts,
  ownerInTime,
  pickedAtOpen,
  shownVersion,
} = require(`${build}/features/conversations/chatArtifacts.js`);
const { subagentAround } = require(`${build}/features/conversations/chatAround.js`);
const { createArtifactsApi } = require(`${build}/api/artifacts.js`);
const { phoneChatOffers } = require(`${build}/api/chatOffers.js`);
const { closeDesktopStudios, desktopStudio } = require(`${build}/api/desktopStudio.js`);
const { fakeDesktopStudio } = require(`${build}/__verify__/fakeDesktopStudio.js`);
const { artifactLinkFor, parseArtifactLink } = require("../../../.mobile-test-build/packages/studio-protocol/src/chat-link.js");

// What a chat's agent made and named (`artifact.save`), on the phone: offered
// where the chat's server keeps it, followed and read through that server's
// connection, and found again from a link in another chat.

const KEY = { workspaceId: "ws", agentId: "agent" };
const PAGE = { id: "checkout", title: "Checkout", format: "page", versions: [{ version: 3, at: 3 }, { version: 2, at: 2 }, { version: 1, at: 1 }] };
const until = async (ready) => {
  for (let tries = 0; !ready(); tries += 1) {
    assert.ok(tries < 200, "waited too long");
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
};

test("artifacts are offered where the chat's server keeps them, to a pairing that may read the chat", () => {
  const offers = (capabilities, scopes) =>
    phoneChatOffers({
      capabilities: ["conversations", "conversation-sessions", ...capabilities],
      conversation: { protocolVersion: 1, minProtocolVersion: 1, capabilities: [] },
      grant: { clientId: "tailnet:phone", name: "phone", owner: false, scopes, ceiling: "bypass" },
    }).artifacts;
  assert.equal(offers(["artifacts"], ["conversation:read"]), true);
  assert.equal(offers(["artifacts"], ["workspace:read"]), false);
  assert.equal(offers([], ["conversation:read"]), false);
});

test("a machine's chat is followed and read on the machine's own server, and again after the connection goes", async (context) => {
  context.after(closeDesktopStudios);
  const kept = [];
  const asked = [];
  const desktop = fakeDesktopStudio({
    scopes: ["conversation:read"],
    container: () => ({ status: 200 }),
    answer: (method, params, carried) => {
      asked.push([method, carried]);
      if (params.artifactId === "gone") return { error: { code: "not_found", message: "No artifact has that id." } };
      return params.artifactId === "basket"
        ? { version: 1, content: "cGljdHVyZQ==", mediaType: "image/png" }
        : { version: params.version, content: "<h1>Checkout</h1>" };
    },
  });
  const target = { baseUrl: "http://mac-mini-artifacts:4100", deviceToken: "mctn_example", machine: "env-build-box" };
  const { holdCarriedStudio } = require(`${build}/api/desktopStudio.js`);
  let release = holdCarriedStudio(target);
  const options = { fetchImpl: desktop.fetchImpl, WebSocket: desktop.WebSocket };
  const api = createArtifactsApi(target, () => desktopStudio(target, options), async (name, picture) => {
    kept.push({ name, picture });
    return "file:///cache/basket.png";
  });
  const heard = [];
  const stop = api.follow(KEY, (artifacts) => heard.push(artifacts));
  const followed = () => [...desktop.subscriptions.values()].includes("artifacts.list");
  await until(followed);
  desktop.push("artifacts.list", { artifacts: [PAGE] });
  await until(() => heard.length === 1);
  assert.equal(heard[0][0].title, "Checkout");

  assert.deepEqual(await api.read(KEY, "checkout", 2), { ok: true, text: "<h1>Checkout</h1>" });
  assert.deepEqual(desktop.requests.find((request) => request.method === "artifacts.read").params, { key: KEY, artifactId: "checkout", version: 2 });
  // A picture is a file on the phone, named by the machine that it came from too.
  assert.deepEqual(await api.read(KEY, "basket", 1), { ok: true, text: "", uri: "file:///cache/basket.png" });
  assert.equal(kept[0].picture.dataBase64, "cGljdHVyZQ==");
  assert.match(kept[0].name, /env-build-box/u);
  const gone = await api.read(KEY, "gone", 1);
  assert.equal(gone.ok, false);
  assert.equal(gone.gone, true);
  assert.deepEqual([...new Set(asked.filter(([method]) => method === "artifacts.read").map(([, carried]) => carried))], ["env-build-box"]);

  // The connection closes for good, as when the person leaves the app a while.
  closeDesktopStudios();
  desktop.subscriptions.clear();
  release = holdCarriedStudio(target);
  await api.read(KEY, "checkout", 3);
  await until(followed);
  desktop.push("artifacts.list", { artifacts: [] });
  await until(() => heard.at(-1).length === 0);
  stop();
  release();
});

/** An artifacts API that a test speaks for. */
function fakeApi(read = async () => ({ ok: true, text: "page" })) {
  const followers = new Set();
  const calls = { follows: 0, reads: [] };
  return {
    calls,
    followers,
    say: (artifacts) => followers.forEach((follower) => follower(artifacts)),
    follow: (_key, onArtifacts) => {
      calls.follows += 1;
      followers.add(onArtifacts);
      return () => followers.delete(onArtifacts);
    },
    read: (_key, artifactId, version) => {
      calls.reads.push(`${artifactId}@${version}`);
      return read(artifactId, version);
    },
    subagents: async () => [],
  };
}

test("a chat is followed once however many cards it has, and a while after the last has scrolled away", () => {
  mock.timers.enable({ apis: ["setTimeout"] });
  try {
    const api = fakeApi();
    const chat = { deviceId: "one-follow", ...KEY };
    const artifacts = createChatArtifacts(api, chat);
    let told = 0;
    const stopNames = onKnownArtifacts(() => (told += 1));
    const stops = [artifacts.subscribe(() => {}), artifacts.subscribe(() => {})];
    assert.equal(api.calls.follows, 1);
    assert.equal(artifacts.list(), null);
    api.say([PAGE]);
    assert.deepEqual(artifacts.list(), [PAGE]);
    // A link in another chat reads its name from here.
    assert.deepEqual(knownArtifacts(chat), [PAGE]);
    assert.equal(knownArtifacts({ ...chat, deviceId: "another" }), null);
    assert.equal(told, 1);
    for (const stop of stops) stop();
    mock.timers.tick(ARTIFACTS_LINGER_MS - 1);
    assert.equal(api.followers.size, 1);
    const back = artifacts.subscribe(() => {});
    mock.timers.tick(ARTIFACTS_LINGER_MS);
    assert.equal(api.followers.size, 1, "a card that came back keeps it");
    back();
    mock.timers.tick(ARTIFACTS_LINGER_MS);
    assert.equal(api.followers.size, 0);
    artifacts.subscribe(() => {})();
    assert.equal(api.calls.follows, 2);
    stopNames();
  } finally {
    mock.timers.reset();
  }
});

test("a version is read once for every screen that draws it, and one that failed is asked for again", async () => {
  let fail = true;
  const api = fakeApi(async () => (fail ? { ok: false, gone: false, message: "The desktop could not answer." } : { ok: true, text: "page" }));
  const chat = { deviceId: "one-read", ...KEY };
  const card = createChatArtifacts(api, chat);
  assert.equal((await card.read("checkout", 3)).ok, false);
  assert.equal(card.held("checkout", 3), null);
  fail = false;
  const both = await Promise.all([card.read("checkout", 3), card.read("checkout", 3)]);
  assert.equal(both[0], both[1]);
  // The full view makes its own, and draws at once what the card has read.
  const screen = createChatArtifacts(fakeApi(), chat);
  assert.deepEqual(screen.held("checkout", 3), { ok: true, text: "page" });
  await screen.read("checkout", 3);
  assert.deepEqual(api.calls.reads, ["checkout@3", "checkout@3"]);
  assert.equal(createChatArtifacts(fakeApi(), { ...chat, deviceId: "another-machine" }).held("checkout", 3), null);
});

test("the newest version is on screen until another is picked", () => {
  assert.deepEqual(shownVersion(PAGE, null), 3);
  assert.deepEqual(shownVersion(PAGE, 2), 2);
  assert.deepEqual(shownVersion(PAGE, 1), 1);
  // One that was let go of since the card was drawn.
  assert.deepEqual(shownVersion(PAGE, 9), 3);
});

test("the newest version's card goes on to the next one as it is saved, and an older one's stays", () => {
  assert.equal(pickedAtOpen(PAGE, 3), null);
  assert.equal(pickedAtOpen(PAGE, 2), 2);
  assert.equal(pickedAtOpen(PAGE, undefined), null);
  // Its server has not said what is newest.
  assert.equal(pickedAtOpen(undefined, 2), 2);
});

test("a press that goes to the owning chat waits for it to be found, and not for ever", async () => {
  const owner = { thread: { agentId: "agent" } };
  assert.equal(await ownerInTime(new Promise((resolve) => setTimeout(() => resolve(owner), 5)), 1_000), owner);
  assert.equal(await ownerInTime(new Promise(() => undefined), 5), null);
  assert.equal(await ownerInTime(Promise.reject(new Error("away")), 1_000), null);
  assert.equal(await ownerInTime(null), null);
});

test("a comment is named by the artifact and its version, as the desktop's is, and two versions are two drawings", () => {
  const pick = { selector: "button", tagName: "button", text: "Pay now", attributes: {}, outerHtml: "<button>Pay now</button>", rect: { x: 0, y: 0, width: 10, height: 10 } };
  const said = artifactCitation(PAGE, 3, { spot: { x: 50, y: 50 }, pick }, "turn-3");
  assert.equal(said.visual.name, "Checkout, version 3");
  assert.equal(said.quote, "Pay now");
  assert.equal(said.turnId, "turn-3");
  assert.equal(said.visual.kind, "drawing");
  assert.notEqual(said.visual.key, artifactCitation(PAGE, 2, null).visual.key);
  assert.equal(artifactCitation({ ...PAGE, format: "picture" }, 3, null).visual.kind, "picture");
});

const link = (environmentId, more = {}) => ({ environmentId, chatId: "ws", agentId: "agent", artifactId: "checkout", under: [], ...more });
const session = { deviceId: "d1", desktopName: "mac-mini", baseUrl: "http://mac-mini:4100", deviceToken: "mctn_example", environmentId: "env-mac-mini", status: "online", tailnetScopes: ["machine:operate"] };

test("a link leads to its chat on whichever machine that is, and nowhere when this phone does not reach it", () => {
  const phone = { rows: [], sessions: [session], shared: null };
  assert.deepEqual(artifactLinkTarget(link("env-mac-mini"), phone), { deviceId: "d1", workspaceId: "ws", agentId: "agent", artifactId: "checkout" });
  assert.equal(artifactLinkTarget(link("env-elsewhere"), phone), null);
  assert.equal(artifactLinkTarget(link("env-mac-mini"), { ...phone, sessions: [{ ...session, status: "revoked" }] }), null);
  // A machine's chat and a container's are listed under ids that name where they are.
  const rows = [{ deviceId: "d1#m:env-build-box", environmentId: "env-build-box" }, { deviceId: "d1#env-container" }];
  assert.equal(artifactLinkTarget(link("env-build-box"), { ...phone, rows }).deviceId, "d1#m:env-build-box");
  assert.equal(artifactLinkTarget(link("env-container"), { ...phone, rows }).deviceId, "d1#env-container");
  // The link that the agent wrote is the one that opens.
  const written = link("env-mac-mini", { under: ["main"] });
  assert.deepEqual(artifactLinkTarget(parseArtifactLink(artifactLinkFor(written)), phone).under, ["main"]);
});

test("a link in a dog bot's chat, which no list has, leads to what is that chat's own", async () => {
  const phone = { rows: [], sessions: [session], shared: null };
  const around = { deviceId: "d1#env-bots", workspaceId: "ws" };
  assert.equal(artifactLinkTarget(link("env-bots"), phone), null);
  assert.equal(artifactLinkTarget(link("env-bots"), phone, around).deviceId, "d1#env-bots");
  assert.deepEqual(artifactLinkTarget(link("env-bots", { agentId: "helper", under: ["agent"] }), phone, around).under, ["agent"]);
  // A chat that the phone does not reach is still not reached from there.
  assert.equal(artifactLinkTarget(link("env-elsewhere"), phone, around), null);
  assert.equal(artifactLinkTarget(link("env-bots", { chatId: "other" }), phone, around), null);

  const thread = { workspaceId: "ws", agentId: "helper" };
  const asked = [];
  const find = async (deviceId, target) => (asked.push([deviceId, target]), { thread });
  const chat = { kind: "chat", environmentId: "env-bots", chatId: "ws", agentId: "helper", under: ["agent"] };
  assert.deepEqual(await subagentAround(chat, around, find), { deviceId: "d1#env-bots", thread });
  assert.deepEqual(asked, [["d1#env-bots", { workspaceId: "ws", agentId: "helper", under: ["agent"] }]]);
  // Any other link, and a sub-agent that is gone, are left to the screen that looks for a link's chat.
  assert.equal(await subagentAround({ ...chat, environmentId: "env-elsewhere" }, around, find), null);
  assert.equal(await subagentAround({ ...chat, chatId: "other" }, around, find), null);
  assert.equal(await subagentAround(chat, null, find), null);
  assert.equal(asked.length, 1);
  assert.equal(await subagentAround(chat, around, async () => null), null);
});

test("the chat that owns an artifact is found, a sub-agent's from the chat at the top", async () => {
  const main = { workspaceId: "ws", agentId: "main", title: "agent-1", chatTitle: "Redesign the checkout", host: { id: "env-build-box" } };
  const subagent = (agentId, title) => ({ workspaceId: "ws", agentId, title, task: "", status: "completed", startedAt: 1, providerId: "claude-agent" });
  const children = { main: [subagent("builder", "Build the page")], builder: [subagent("artist", "Draw the basket")] };
  const api = { list: async () => [main], artifacts: { subagents: async ({ agentId }) => children[agentId] ?? [] } };
  assert.deepEqual(await findArtifactOwner(api, { workspaceId: "ws", agentId: "main" }), { thread: main });
  const owner = await findArtifactOwner(api, { workspaceId: "ws", agentId: "artist", under: ["main", "builder"] });
  assert.equal(owner.thread.title, "Draw the basket");
  assert.deepEqual(owner.thread.host, main.host, "it runs where its chat does");
  assert.deepEqual(owner.parent, { agentId: "builder", name: "Build the page", main: false });
  assert.equal(await findArtifactOwner(api, { workspaceId: "ws", agentId: "nobody", under: ["main"] }), null);
  assert.equal(await findArtifactOwner(api, { workspaceId: "ws", agentId: "elsewhere" }), null);
});

test("a press that names a sub-agent by its own id finds it through its chat, with the way up to its parent", async () => {
  const chat = (agentId, workspaceId = "ws") => ({ workspaceId, agentId, title: agentId, providerId: "claude-agent" });
  const main = chat("main");
  const subagent = (agentId, title) => ({ workspaceId: "ws", agentId, title, task: "", status: "completed", startedAt: 1, providerId: "claude-agent" });
  const children = { main: [subagent("builder", "Build the page")], builder: [subagent("artist", "Draw the basket")] };
  const asked = [];
  const api = { list: async () => [main, chat("other", "ws-2")], artifacts: { subagents: async ({ agentId }) => (asked.push(agentId), children[agentId] ?? []) } };
  assert.deepEqual(await findPressedChat(api, { workspaceId: "ws", agentId: "main" }), { thread: main });
  assert.deepEqual(asked, [], "a listed chat needs no asking");
  const found = await findPressedChat(api, { workspaceId: "ws", agentId: "artist" });
  assert.equal(found.thread.agentId, "artist");
  assert.deepEqual(found.parent, { agentId: "builder", name: "Build the page", main: false });
  assert.equal(await findPressedChat(api, { workspaceId: "ws", agentId: "nobody" }), null);
  assert.ok(!asked.includes("other"), "another chat's agents are not asked");
});
