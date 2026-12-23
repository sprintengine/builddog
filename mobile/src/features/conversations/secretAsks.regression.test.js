const assert = require("node:assert/strict");
const { test } = require("node:test");
const build = "../../../.mobile-test-build/mobile/src";
const { secretAskGoesTo, secretAskReady, secretAskSettled, secretPageHost } = require(`${build}/features/conversations/secretAskLogic.js`);
const { phoneChatOffers } = require(`${build}/api/chatOffers.js`);
const { createSecretAsksApi } = require(`${build}/api/secretAsks.js`);
const { closeDesktopStudios, desktopStudio } = require(`${build}/api/desktopStudio.js`);
const { fakeDesktopStudio } = require(`${build}/__verify__/fakeDesktopStudio.js`);

// A secret that a chat's agent asks the person for, on the phone: offered only
// where the desktop keeps the asks, answered by a method of its own, and said
// to go where BuildDog sends it.

const ASK = {
  name: "deploy",
  title: "Deploy key",
  reason: "To release the site.",
  use: { kind: "site", sites: ["https://api.example.com", "https://up.example.com"] },
  fields: [
    { name: "user", label: "User name", hidden: false, optional: true },
    { name: "key", label: "Key", hidden: true, optional: false },
  ],
  state: "waiting",
};
const KEY = { workspaceId: "ws", agentId: "agent" };
const until = async (ready) => {
  for (let tries = 0; !ready(); tries += 1) {
    assert.ok(tries < 200, "waited too long");
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
};

test("the asks are offered where the desktop keeps them, and answered only by a pairing that may act in the chat", () => {
  const welcome = (capabilities, scopes) => ({
    capabilities: ["conversations", "conversation-sessions", ...capabilities],
    conversation: { protocolVersion: 1, minProtocolVersion: 1, capabilities: [] },
    grant: { clientId: "tailnet:phone", name: "phone", owner: false, scopes, ceiling: "bypass" },
  });
  const read = (offers) => [offers.secretAsks, offers.answerSecrets];
  assert.deepEqual(read(phoneChatOffers(welcome(["agent-secrets"], ["conversation:read", "conversation:operate"]))), [true, true]);
  assert.deepEqual(read(phoneChatOffers(welcome(["agent-secrets"], ["conversation:read"]))), [true, false]);
  assert.deepEqual(read(phoneChatOffers(welcome([], ["conversation:read", "conversation:operate"]))), [false, false]);
});

test("the card says where the value goes, waits for what is needed, and rests as one line", () => {
  assert.match(secretAskGoesTo(ASK), /only to api\.example\.com and up\.example\.com\./u);
  assert.match(secretAskGoesTo({ ...ASK, use: { kind: "file" } }), /can read this/u);
  assert.equal(secretAskReady(ASK, { user: "dev" }), false);
  assert.equal(secretAskReady(ASK, { key: "  " }), false);
  assert.equal(secretAskReady(ASK, { key: "made-up" }), true);
  assert.equal(secretAskSettled(ASK), null);
  assert.match(secretAskSettled({ ...ASK, state: "saved", by: "Phone" }), /^Phone saved/u);
});

test("the link names the host that it opens", () => {
  assert.equal(secretPageHost("https://example.com/keys?x=1"), "example.com");
  assert.equal(secretPageHost("https://bank.example@other.example/"), null);
  assert.equal(secretPageHost("http://example.com"), null);
  assert.equal(secretPageHost(undefined), null);
});

test("the asks are followed again on a new connection, and an answer goes up by its own method", async (context) => {
  context.after(closeDesktopStudios);
  const desktop = fakeDesktopStudio({
    scopes: ["conversation:read", "conversation:operate"],
    answer: (method) => (method === "agentSecrets.dismiss" ? { error: { code: "conflict", message: "Answered already." } } : {}),
  });
  const target = { baseUrl: "http://mac-mini-secrets:4100", deviceToken: "mctn_example" };
  const options = { fetchImpl: desktop.fetchImpl, WebSocket: desktop.WebSocket };
  let commands = 0;
  const api = createSecretAsksApi(target, () => desktopStudio(target, options), () => `command-${++commands}`);
  const heard = [];
  const stop = api.follow(KEY, (asks) => heard.push(asks));
  const followed = () => [...desktop.subscriptions.values()].includes("agentSecrets.asks");
  await until(followed);
  desktop.push("agentSecrets.asks", { asks: [ASK] });
  await until(() => heard.length === 1);
  assert.equal(heard[0][0].name, "deploy");

  // The connection closes for good, as when the person leaves the app to copy a key.
  closeDesktopStudios();
  desktop.subscriptions.clear();
  assert.deepEqual(await api.save(KEY, "deploy", { key: "made-up" }), { ok: true });
  const saved = desktop.requests.find((request) => request.method === "agentSecrets.save");
  assert.deepEqual(saved.params, { key: KEY, name: "deploy", values: { key: "made-up" }, commandId: "command-1" });
  await until(followed);
  desktop.push("agentSecrets.asks", { asks: [{ ...ASK, state: "saved" }] });
  await until(() => heard.at(-1)[0].state === "saved");
  assert.deepEqual(await api.dismiss(KEY, "deploy"), { ok: false, message: "Answered already." });
  stop();
});
