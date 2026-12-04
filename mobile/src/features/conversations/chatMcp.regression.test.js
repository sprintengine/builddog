const assert = require("node:assert/strict");
const { test } = require("node:test");
const {
  nextMcpRead,
  phoneMcpPill,
  readPhoneMcpServers,
} = require("../../../.mobile-test-build/mobile/src/features/conversations/chatMcpLogic.js");
const { phonePillRow } = require("../../../.mobile-test-build/mobile/src/features/conversations/chatPillsLogic.js");

const answer = {
  workspaceId: "ws-1",
  skills: [],
  servers: [
    { id: "postgres", status: "failed", error: "Connection refused\non port 5432." },
    { id: "figma", status: "needs-auth" },
    {
      id: "plugin:github:github",
      status: "connected",
      toolCount: 3,
      plugin: "github@curated",
      tools: [
        { name: "get_pull_request", description: "Read a pull request,\nits checks", readOnly: true },
        { name: "merge_pull_request", description: "Merge it", destructive: true },
        { name: "", description: "no name" },
      ],
    },
    { id: "plugin:github:github", status: "failed" },
    { id: "", status: "connected" },
    { id: "odd", status: "ready", toolCount: -1, tools: "not a list" },
  ],
};

test("the desktop's answer is read fail-soft, each tool's words cut to one line", () => {
  const servers = readPhoneMcpServers(answer);
  assert.deepEqual(
    servers.map((server) => server.id),
    ["postgres", "figma", "plugin:github:github", "odd"],
  );
  assert.equal(servers[0].error, "Connection refused on port 5432.");
  assert.deepEqual(servers[2].tools, [
    { name: "get_pull_request", description: "Read a pull request, its checks", readOnly: true },
    { name: "merge_pull_request", description: "Merge it", destructive: true },
  ]);
  assert.equal(servers[2].plugin, "github@curated");
  // A state the phone does not know is no state, and a list that is not one is no list.
  assert.deepEqual(servers[3], { id: "odd" });
  assert.deepEqual(readPhoneMcpServers(null), []);
  assert.deepEqual(readPhoneMcpServers({ servers: "x" }), []);
});

test("the pill counts only the connected servers, and shows once a read names any", () => {
  assert.equal(phoneMcpPill({ state: "idle" }, true), null);
  assert.equal(phoneMcpPill({ state: "ready", servers: [] }, true), null);
  const servers = readPhoneMcpServers(answer);
  assert.deepEqual(phoneMcpPill({ state: "ready", servers }, true), { connected: 1, total: 4, known: true });
  // An agent that never says how its servers connected, and servers no chat has reported yet, are not counted.
  assert.equal(phoneMcpPill({ state: "ready", servers }, false).known, false);
  assert.equal(phoneMcpPill({ state: "ready", servers: [{ id: "linear" }] }, true).known, false);
  assert.equal(phonePillRow({ order: [] }, { knowledge: null, skills: false, mcp: true }).draws, true);
  assert.equal(phonePillRow({ order: [] }, { knowledge: null, skills: false }).draws, false);
});

test("a read that fails keeps what the last one said", () => {
  const ready = { state: "ready", servers: [{ id: "playwright", status: "connected" }] };
  assert.equal(nextMcpRead(ready, { ok: false, message: "offline" }), ready);
  assert.deepEqual(nextMcpRead({ state: "loading" }, { ok: false, message: "offline" }), {
    state: "failed",
    message: "offline",
  });
  assert.deepEqual(nextMcpRead({ state: "loading" }, { ok: true, data: [] }), { state: "ready", servers: [] });
});
