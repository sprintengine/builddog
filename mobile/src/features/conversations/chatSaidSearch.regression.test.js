/* global __dirname */
const assert = require("node:assert/strict");
const path = require("node:path");
const { test } = require("node:test");

// What was said in the chats, as the phone's list searches it: every machine
// asked at once, each answer shown as it comes, and one line under a chat that
// was found by its words and not by its name.

const buildRoot = path.resolve(__dirname, "../../../.mobile-test-build/mobile");
const { saidLineOf, searchSaid } = require(path.join(buildRoot, "src/features/conversations/chatSaidSearch.js"));

const hit = (snippet, more = {}) => ({ agentId: "a1", seq: 1, snippet, from: "person", ...more });
const answer = (workspaceId, ...hits) => ({
  ok: true,
  data: { truncated: false, chats: [{ workspaceId, chatTitle: workspaceId, hits, count: hits.length }] },
});
const row = (more = {}, thread = {}) => ({
  deviceId: "mac",
  desktopName: "mac-mini",
  projectName: null,
  workspaceTitle: "Icons",
  workspaceChats: 1,
  thread: { workspaceId: "w1", agentId: "a1", title: "Icons", providerId: "claude-agent", ...thread },
  ...more,
});
const settled = () => new Promise((done) => setImmediate(done));

test("every machine is asked at once, and each answer is said as it comes", async () => {
  const release = {};
  const place = (deviceId) => ({ deviceId, search: () => new Promise((done) => (release[deviceId] = done)) });
  const said = [];
  searchSaid("login", (search) => said.push(search)).ask([place("mac"), place("box"), place("off")]);
  assert.deepEqual(Object.keys(release), ["mac", "box", "off"]);
  release.box(answer("w2", hit("the login page")));
  await settled();
  assert.deepEqual([...said.at(-1).found.keys()], ["box|w2"]);
  assert.equal(said.at(-1).searching, true);
  release.off({ ok: false, message: "off" });
  release.mac(answer("w1", hit("a login")));
  await settled();
  assert.deepEqual([...said.at(-1).found.keys()].sort(), ["box|w2", "mac|w1"]);
  assert.deepEqual([said.at(-1).searching, said.at(-1).failed], [false, false], "one machine that is off costs only its own");
});

test("a search that no machine could answer says so, and one that was stopped says nothing", async () => {
  const said = [];
  const off = { deviceId: "mac", search: () => Promise.reject(new Error("off")) };
  searchSaid("login", (search) => said.push(search)).ask([off]);
  await settled();
  assert.deepEqual([said.at(-1).searching, said.at(-1).failed], [false, true]);
  const stopped = searchSaid("login", () => assert.fail("stopped"));
  stopped.ask([off]);
  stopped.stop();
  await settled();
});

test("a desktop that connects after the words were typed is asked too, and the others not again", async () => {
  const asked = [];
  const place = (deviceId, workspaceId) => ({
    deviceId,
    search: async (query) => (asked.push(`${deviceId} ${query}`), answer(workspaceId, hit("the login page"))),
  });
  const said = [];
  const search = searchSaid("login", (next) => said.push(next));
  search.ask([]);
  assert.deepEqual([said.at(-1).searching, said.at(-1).failed], [false, true], "nobody was there to ask, so nothing is claimed about what was said");
  search.ask([place("mac", "w1")]);
  assert.deepEqual([said.at(-1).searching, said.at(-1).failed], [true, false]);
  await settled();
  search.ask([place("mac", "w1"), place("box", "w2")]);
  assert.deepEqual([...said.at(-1).found.keys()], ["mac|w1"], "what was found stays up meanwhile");
  await settled();
  assert.deepEqual(asked, ["mac login", "box login"]);
  assert.deepEqual([...said.at(-1).found.keys()].sort(), ["box|w2", "mac|w1"]);
});

test("a chat shows the words it was found by, unless its own name holds them", () => {
  const search = { query: "giraffe icon", found: new Map([["mac|w1", [hit(`${"padding ".repeat(8)}the icon is a giraffe`)]]]), searching: false, failed: false };
  const line = saidLineOf(row(), search, "giraffe icon");
  assert.equal(line.speaker, "You");
  assert.ok(line.text.indexOf("icon") < 20, "the match is near the start of a narrow line");
  assert.equal(saidLineOf(row(), search, "icons"), null, "the name says it");
  assert.equal(saidLineOf(row(), search, "giraffe icon zebra"), null, "left from an earlier keystroke");
  assert.equal(saidLineOf(row({ deviceId: "box" }), search, "giraffe"), null, "another machine's chat");
});

test("in a chat with several agents the line sits on the agent it was said to", () => {
  const search = { query: "giraffe", found: new Map([["mac|w1", [hit("a giraffe", { agentId: "a2" })]]]), searching: false, failed: false };
  assert.equal(saidLineOf(row({ workspaceChats: 2 }), search, "giraffe"), null);
  assert.equal(saidLineOf(row({ workspaceChats: 2 }, { agentId: "a2" }), search, "giraffe").text, "a giraffe");
});
