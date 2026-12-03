/* global __dirname */
const assert = require("node:assert/strict");
const path = require("node:path");
const test = require("node:test");

// The knowledge base in the phone's "+" sheet, paged as the desktop's "+" menu
// slides: the kinds, then each kind's choices; a pick sets it on the desktop.

const buildRoot = path.resolve(__dirname, "../../../.mobile-test-build/mobile");
const { knowledgeLocation, knowledgeRows, knowledgePageTitle, typedKnowledgeChoice } = require(
  path.join(buildRoot, "src/features/conversations/knowledgeBaseLogic.js"),
);

const STATE = {
  projectRoot: "/Users/dev/studio",
  knowledgeBase: { kind: "folder", path: "/Users/dev/notes/studio-knowledge" },
  home: "/Users/dev",
  choices: {
    folders: ["/Users/dev/notes/studio-knowledge", "/Users/dev/Documents/research"],
    mcpServers: [{ id: "docs-search", name: "docs-search" }],
  },
};

test("the + row says where it is, from ~", () => {
  assert.equal(knowledgeLocation(STATE), "~/notes/studio-knowledge");
  assert.equal(knowledgeLocation({ ...STATE, knowledgeBase: null }), null);
  assert.equal(knowledgeLocation(null), null);
});

test("the kinds, with where it is beside its kind, and Don't use once one is set", () => {
  const rows = knowledgeRows({ page: "kinds", state: STATE });
  assert.deepEqual(
    rows.map((row) => [row.kind, row.label, row.sub ?? null]),
    [
      ["page", "Folder", "~/notes/studio-knowledge"],
      ["page", "GitHub repository", null],
      ["page", "MCP server", null],
      ["pick", "Don't use a knowledge base", null],
    ],
  );
  assert.equal(rows[3].choice, null);
  assert.equal(knowledgeRows({ page: "kinds", state: { ...STATE, knowledgeBase: null } }).length, 3);
  assert.equal(knowledgePageTitle("kinds"), "Knowledge base");
  assert.equal(knowledgePageTitle("repository"), "GitHub repository");
});

test("a desktop from before knowledge bases says so, and offers no kind", () => {
  const rows = knowledgeRows({ page: "kinds", state: null, refusal: "This desktop can't keep a knowledge base yet." });
  assert.equal(rows[0].kind, "note");
  assert.ok(rows.filter((row) => row.kind === "page").every((row) => row.disabled));
});

test("a folder is picked from those in use, the one in force ticked, or typed", () => {
  const rows = knowledgeRows({ page: "folder", state: STATE });
  const picks = rows.filter((row) => row.kind === "pick");
  assert.deepEqual(
    picks.map((row) => [row.label, row.selected]),
    [
      ["~/notes/studio-knowledge", true],
      ["~/Documents/research", false],
    ],
  );
  assert.deepEqual(picks[1].choice, { kind: "folder", path: "/Users/dev/Documents/research" });
  assert.equal(rows.at(-1).kind, "field");
  assert.deepEqual(typedKnowledgeChoice("folder", " /Users/dev/kb "), { kind: "folder", path: "/Users/dev/kb" });
  assert.equal(typedKnowledgeChoice("folder", "  "), null);
});

test("a repository is picked from yours, narrowed by what is typed, or typed as a link", () => {
  const repositories = { list: [{ repository: "acme/studio-knowledge" }, { repository: "acme/handbook" }] };
  const all = knowledgeRows({ page: "repository", state: STATE, repositories });
  assert.deepEqual(
    all.filter((row) => row.kind === "pick").map((row) => row.label),
    ["acme/studio-knowledge", "acme/handbook"],
  );
  const narrowed = knowledgeRows({ page: "repository", state: STATE, repositories, query: "hand" });
  assert.deepEqual(
    narrowed.filter((row) => row.kind === "pick").map((row) => row.label),
    ["acme/handbook"],
  );
  assert.deepEqual(typedKnowledgeChoice("repository", "https://github.com/acme/notes"), {
    kind: "repository",
    repository: "acme/notes",
  });
  assert.equal(typedKnowledgeChoice("repository", "not a repository"), null);
  const unlisted = knowledgeRows({ page: "repository", state: STATE, repositories: { list: [], note: "No GitHub CLI." } });
  assert.ok(unlisted.some((row) => row.kind === "note" && row.label === "No GitHub CLI."));
});

test("an MCP server installed on the desktop is picked by name", () => {
  const rows = knowledgeRows({ page: "mcp", state: STATE });
  const pick = rows.find((row) => row.kind === "pick");
  assert.deepEqual(pick.choice, { kind: "mcp", serverId: "docs-search" });
  assert.equal(
    knowledgeRows({ page: "mcp", state: { ...STATE, choices: { folders: [], mcpServers: [] } } })[0].kind,
    "note",
  );
});
