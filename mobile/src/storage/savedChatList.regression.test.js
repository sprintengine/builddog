/* global __dirname */
// The saved chat list over the phone's file system, with the files and the
// timer stood in for: what one launch writes is what the next one reads.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const { createRequire } = require("node:module");
const { test } = require("node:test");
const compiled = path.resolve(__dirname, "../../.mobile-test-build/mobile/src/storage/savedChatList.js");
const localRequire = createRequire(compiled);
const { SAVED_CHATS_MAX } = localRequire("../features/conversations/savedChatListLogic.js");

/** One launch of the app over a disk that outlives it. */
function launch(disk) {
  const timers = [];
  class File {
    get exists() {
      return disk.text !== undefined;
    }
    async text() {
      return disk.text;
    }
    write(text) {
      if (disk.full) throw new Error("No space left.");
      disk.writes = (disk.writes ?? 0) + 1;
      disk.text = text;
    }
  }
  const module = { exports: {} };
  vm.runInNewContext(
    fs.readFileSync(compiled, "utf8"),
    {
      exports: module.exports,
      module,
      setTimeout: (run) => timers.push(run),
      require: (name) => (name === "expo-file-system" ? { File, Paths: { document: "/documents" } } : localRequire(name)),
    },
    { filename: compiled },
  );
  return {
    list: module.exports.savedChatList,
    fire() {
      for (const run of timers.splice(0)) run();
    },
  };
}

const models = {
  cli: "claude-code",
  cliLabel: "Claude Code",
  liveModelSwitch: true,
  options: Array.from({ length: 40 }, (_, i) => ({ id: `model-${i}`, label: `Model ${i}` })),
};
const row = (i, thread = {}) => ({
  deviceId: "one",
  desktopName: "mac-mini",
  projectName: "acme",
  thread: { workspaceId: "w", agentId: `a${i}`, title: `chat ${i}`, providerId: "claude", modelId: "model-1", phase: "idle", updatedAt: i, ...thread },
});

test("the next launch reads the list back whole, with nothing drawn as working", async () => {
  const disk = {};
  const before = launch(disk);
  assert.equal((await before.list.load()).length, 0);
  const rows = [row(1, { models }), row(2, { models, phase: "running", backgroundWork: { agents: 1, monitors: 0 } }), row(3)];
  before.list.save(() => []);
  before.list.save(() => rows);
  before.fire();
  before.list.save(() => rows);
  before.fire();
  assert.equal(disk.writes, 1, "saves close together, and of the same list, write once");
  assert.equal(disk.text.split("model-39").length - 1, 1, "a catalogue that chats share is written once");
  const read = await launch(disk).list.load();
  assert.deepEqual(read, [row(1, { models }), { ...row(2, { models }), thread: { ...row(2, { models }).thread, backgroundWork: undefined } }, row(3)]);
});

test("a long list keeps its newest chats", async () => {
  const disk = {};
  const before = launch(disk);
  before.list.save(() => Array.from({ length: SAVED_CHATS_MAX + 5 }, (_, i) => row(i)));
  before.fire();
  const read = await launch(disk).list.load();
  assert.equal(read.length, SAVED_CHATS_MAX);
  assert.equal(Math.min(...read.map((entry) => entry.thread.updatedAt)), 5);
});

test("a file that cannot be read is no list, and a full disk stops nothing", async () => {
  for (const text of ["", "{", "null", "[]", '{"version":0,"catalogs":[],"rows":[]}', '{"version":1,"catalogs":[],"rows":[null,{},{"deviceId":"one"}]}'])
    assert.equal((await launch({ text }).list.load()).length, 0, text);
  const full = launch({ full: true });
  full.list.save(() => [row(1)]);
  full.fire();
});
