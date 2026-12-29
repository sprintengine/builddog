const assert = require("node:assert/strict");
const { test } = require("node:test");
const {
  chatReferences,
  pullRequestReferences,
} = require("../../../.mobile-test-build/mobile/src/features/conversations/referenceLogic.js");

const pr = (number) => ({ number, title: `Change ${number}`, url: `https://github.com/acme/app/pull/${number}`, state: "open" });
const row = (workspaceId, more = {}, pullRequests = []) => ({
  deviceId: "desk",
  environmentId: "env-desk",
  workspaceTitle: workspaceId,
  projectName: "app",
  projectKey: "app",
  ...more,
  thread: { workspaceId, providerId: "codex-agent", agentId: `${workspaceId}-agent`, title: "", createdAt: more.at ?? 0, pullRequests },
});
const open = { deviceId: "desk", workspaceId: "mine", agentId: "mine-agent" };
const chats = [
  row("mine", {}, [pr(3)]),
  row("older", { at: 1 }, [pr(8), pr(3)]),
  row("newer", { at: 2, projectKey: "other" }, [pr(20)]),
  row("elsewhere", { deviceId: "laptop", desktopName: "Laptop", environmentId: "env-laptop", at: 3 }),
];

test("@ offers the chats of every machine with their agent's mark, those of the chat's own desktop first", () => {
  const rows = chatReferences(chats, open);
  assert.deepEqual(
    rows.map((entry) => [entry.label, entry.detail, entry.mark.cli]),
    [["newer", "app", "codex"], ["older", "app", "codex"], ["elsewhere", "Laptop", "codex"]],
  );
  assert.equal(rows[0].markdown, "[newer](builddog://chat/env-desk/newer)");
});

test("@ leaves out a project's thread, whichever machine it is on", () => {
  const thread = row("tax", { deviceId: "laptop", environmentId: "env-laptop", threadOf: { agentId: "lead", name: "Shop", main: true } });
  assert.equal(chatReferences([...chats, thread], open).some((entry) => entry.label === "tax"), false);
});

test("# offers the pull requests of the chat's project, its own first", () => {
  assert.deepEqual(
    pullRequestReferences(chats, open, [pr(3)]).map((entry) => entry.label),
    ["#3 Change 3", "#8 Change 8"],
  );
});
