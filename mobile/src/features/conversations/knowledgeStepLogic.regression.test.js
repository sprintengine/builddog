/* global __dirname */
const assert = require("node:assert/strict");
const path = require("node:path");
const test = require("node:test");

// The steps that used the chat's knowledge base, as the phone draws them: a
// run of reads is one row of the files, a search is its question and sources.

const buildRoot = path.resolve(__dirname, "../../../.mobile-test-build/mobile");
const { knowledgeStepRuns, knowledgeReadsHead, knowledgeSearchHead, knowledgeSourceCount } = require(
  path.join(buildRoot, "src/features/conversations/knowledgeStepLogic.js"),
);

const note = (name) => ({ path: `/Users/dev/notes/${name}`, name });
const read = (id, names, extra = {}) => ({
  id,
  name: "Read",
  status: "ok",
  knowledge: { kind: "read", files: names.map(note) },
  ...extra,
});
const search = {
  id: "s1",
  name: "mcp__docs__search",
  kind: "mcp",
  status: "ok",
  input: { query: "Where is the app ID used?" },
  output: JSON.stringify({ results: [{ path: "release/update-feed.md" }, { path: "release/app-id.md" }] }),
  knowledge: { kind: "search" },
};
const edit = { id: "e1", name: "Edit", status: "ok", input: { file_path: "a.ts" } };

test("steps that never used the knowledge base stay one fold", () => {
  assert.equal(knowledgeStepRuns([edit]), null);
});

test("three notes read in a row are one row listing the three", () => {
  const runs = knowledgeStepRuns([read("r1", ["README.md"]), read("r2", ["product/naming.md"]), read("r3", ["release/update-feed.md"]), edit]);
  assert.deepEqual(
    runs.map((run) => [run.kind, run.tools.map((tool) => tool.id)]),
    [
      ["reads", ["r1", "r2", "r3"]],
      ["steps", ["e1"]],
    ],
  );
  const head = knowledgeReadsHead(runs[0].tools);
  assert.equal(head.label, "Read 3 files from the knowledge base");
  assert.deepEqual(
    head.files.map((file) => file.name),
    ["README.md", "product/naming.md", "release/update-feed.md"],
  );
});

test("a read still running says so, and one that failed stays a step of its own", () => {
  const failed = read("r2", ["b.md"], { status: "error" });
  const runs = knowledgeStepRuns([read("r1", ["a.md"], { status: "running" }), failed]);
  assert.deepEqual(
    runs.map((run) => [run.kind, run.tools.map((tool) => tool.id)]),
    [
      ["reads", ["r1"]],
      ["steps", ["r2"]],
    ],
  );
  const head = knowledgeReadsHead(runs[0].tools);
  assert.equal(head.label, "Reading 1 file from the knowledge base");
  assert.equal(head.live, true);
});

test("a search says what it asked and how many sources came back", () => {
  const head = knowledgeSearchHead(search);
  assert.equal(head.label, "Searched the knowledge base for “Where is the app ID used?”");
  assert.equal(knowledgeSourceCount(head.sources.length), "2 sources");
  assert.deepEqual(head.sources, ["release/update-feed.md", "release/app-id.md"]);
  const live = knowledgeSearchHead({ ...search, status: "running", output: undefined });
  assert.equal(live.label, "Searching the knowledge base for “Where is the app ID used?”");
  assert.deepEqual(live.sources, []);
});
