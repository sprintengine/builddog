const assert = require("node:assert/strict");
const test = require("node:test");

const {
  normalizeRecentSetups,
  providersByUse,
  recentSetups,
  recordRecentSetup,
  sameSetup,
  setupsOfChats,
} = require("../../../.mobile-test-build/mobile/src/features/conversations/recentSetupLogic.js");
const { newChatProviders } = require("../../../.mobile-test-build/mobile/src/features/conversations/modelPickerLogic.js");
const { offeredPermissionPresets } = require("../../../.mobile-test-build/mobile/src/features/conversations/launchLogic.js");

const runtime = (id, displayName, models, levels = []) => ({
  id,
  displayName,
  supportsModelSelection: true,
  models,
  ...(levels.length ? { reasoningLevels: levels } : {}),
});
const providers = newChatProviders([
  runtime("aider", "Aider", [{ id: "aider-1", label: "Aider One" }]),
  runtime(
    "claude-code",
    "Claude Code",
    [
      { id: "opus", label: "Opus" },
      { id: "opus[1m]", label: "Opus 1M" },
      { id: "haiku", label: "Haiku" },
    ],
    [
      { id: "low", label: "Low" },
      { id: "high", label: "High" },
    ],
  ),
  runtime("codex", "Codex", [{ id: "gpt", label: "GPT" }]),
]);
const everyAccess = (cli) => offeredPermissionPresets({ fourPresets: true, cli });
const setup = (cli, model = null, effort = null, access = null, fast = false) => ({
  cli,
  model,
  effort,
  fast,
  access,
});
const rows = (started, listed = [], accessOffered = everyAccess, fastOffered = true) =>
  recentSetups({ started, listed, providers, accessOffered, fastOffered }).map((row) => [row.name, row.detail]);

test("a started setup goes to the front, once only, and the list stays short", () => {
  const first = setup("codex", "gpt");
  const second = setup("claude-code", "opus", "high", "manual");
  const twice = recordRecentSetup(recordRecentSetup(recordRecentSetup([], first), second), first);
  assert.deepEqual(twice, [first, second]);
  const otherAccess = { ...second, access: "bypass" };
  assert.equal(recordRecentSetup(twice, otherAccess).length, 3, "the same model with another access is another setup");
  let many = [];
  for (let at = 0; at < 40; at += 1) many = recordRecentSetup(many, setup("codex", `model-${at}`));
  assert.equal(many.length, 12);
  assert.equal(many[0].model, "model-39");
});

test("what is stored is read back, and an access that this build does not know drops its setup", () => {
  const kept = setup("claude-code", "opus", "high", "bypass");
  const stored = [kept, { ...kept, access: "everything" }, { model: "gpt" }, null, setup("codex"), { cli: "codex", model: "gpt" }];
  assert.deepEqual(normalizeRecentSetups(JSON.parse(JSON.stringify(stored))), [kept, setup("codex")]);
  assert.deepEqual(normalizeRecentSetups({ cli: "codex" }), []);
});

test("a row names the model, and says the window, the reasoning and always the access", () => {
  assert.deepEqual(rows([setup("claude-code", "opus[1m]", "high", "bypass"), setup("claude-code", "opus", null, "auto"), setup("codex")]), [
    ["Opus", "1M · High · Bypass permissions"],
    ["Opus", "Auto · Auto access"],
    ["Codex", "Desktop default"],
  ]);
});

test("a setup that the desktop cannot run as it was is left out, and the next one takes its row", () => {
  const started = [
    setup("gone", "x"),
    setup("codex", "retired"),
    setup("codex", "gpt", null, "bypass"),
    setup("claude-code", "opus", "removed-level", "manual"),
    setup("claude-code", "opus", null, "manual"),
    setup("claude-code", "haiku", "low", "manual"),
    setup("aider", "aider-1", null, "manual"),
    setup("codex", "gpt", null, "manual"),
  ];
  const noBypass = () => [{ id: "manual", label: "Manual" }];
  assert.deepEqual(rows(started, [], noBypass), [
    ["Opus", "Auto · Manual"],
    ["Haiku", "Low · Manual"],
    ["Aider One", "Manual"],
  ]);
});

test("the listed chats fill the free rows, with the effort and access left at their defaults", () => {
  const chat = (providerId, modelId, updatedAt, extra = {}) => ({
    thread: { providerId, modelId, updatedAt, permissionPreset: "bypass", ...extra },
  });
  const listed = setupsOfChats([
    chat("codex-agent", "gpt", 10),
    chat("claude-agent", "opus", 30, { fast: true, reasoningEffort: "high" }),
    chat("claude-agent", "opus", 20),
    chat("whatever", "x", 50),
    chat("claude-agent", "default", 5),
  ]);
  assert.deepEqual(listed, [setup("claude-code", "opus"), setup("codex", "gpt"), setup("claude-code")]);
  assert.deepEqual(rows([], listed), [
    ["Opus", "Auto · Desktop default"],
    ["GPT", "Desktop default"],
    ["Claude Code", "Auto · Desktop default"],
  ]);
  // A model that this phone has started chats with is not listed again without its effort and access.
  assert.deepEqual(rows([setup("claude-code", "opus", "high", "manual")], listed), [
    ["Opus", "High · Manual"],
    ["GPT", "Desktop default"],
    ["Claude Code", "Auto · Desktop default"],
  ]);
});

test("only the setup in use, in every part, is the current one", () => {
  const current = setup("claude-code", "opus", "high", "manual");
  assert.equal(sameSetup(current, { ...current }), true);
  for (const other of [{ cli: null }, { model: "opus[1m]" }, { effort: null }, { fast: true }, { access: "bypass" }])
    assert.equal(sameSetup(current, { ...current, ...other }), false);
});

test("the CLIs used last come first, and the others keep their order", () => {
  const order = (setups) => providersByUse(providers, setups).map((provider) => provider.cli);
  assert.deepEqual(order([setup("codex"), setup("claude-code"), setup("codex", "gpt")]), ["codex", "claude-code", "aider"]);
  assert.deepEqual(order([]), ["aider", "claude-code", "codex"]);
});

test("Fast is part of a setup, and a setup stored without it has it off", () => {
  const plain = setup("claude-code", "opus", "high", "manual");
  const quick = { ...plain, fast: true };
  assert.deepEqual(recordRecentSetup([plain], quick), [quick, plain]);
  const { fast: _fast, ...older } = plain;
  assert.deepEqual(normalizeRecentSetups([older, quick, { ...plain, fast: "yes" }]), [plain, quick, plain]);
});

test("Fast is said where it is on, and is dropped where it cannot be used", () => {
  const model = (id, label, extra) => ({ id, label, family: id, familyDefault: true, contextLabel: "Standard", ...extra });
  const withFast = newChatProviders([
    {
      ...runtime("codex", "Codex", []),
      catalog: {
        conversational: true,
        providerLabel: "Codex",
        models: [model("quick", "Quick", { fastMode: true }), model("plain", "Plain", {})],
      },
    },
  ]);
  const quick = setup("codex", "quick", null, "manual", true);
  const read = (started, fastOffered) =>
    recentSetups({ started, listed: [], providers: withFast, accessOffered: everyAccess, fastOffered }).map((row) => [
      row.name,
      row.detail,
      row.setup.fast,
    ]);
  const started = [quick, { ...quick, fast: false }, { ...quick, model: "plain" }];
  assert.deepEqual(read(started, true), [
    ["Quick", "Fast · Manual", true],
    ["Quick", "Manual", false],
    ["Plain", "Manual", false],
  ]);
  // A schedule does not carry it, so the two setups that differ only in Fast are one row.
  assert.deepEqual(read(started, false), [
    ["Quick", "Manual", false],
    ["Plain", "Manual", false],
  ]);
});

test("the effort is said as the model can run it now", () => {
  const levels = ["low", "medium", "high"].map((id) => ({ id, label: id }));
  const [provider] = newChatProviders([runtime("claude-code", "Claude Code", [{ id: "opus", label: "Opus" }], levels)]);
  const limited = { ...provider, models: [{ id: "opus", effortLevels: ["low", "medium"] }] };
  const [row] = recentSetups({
    started: [setup("claude-code", "opus", "high")],
    listed: [],
    providers: [limited],
    accessOffered: everyAccess,
    fastOffered: true,
  });
  assert.equal(row.setup.effort, "medium");
  assert.equal(row.detail, "medium · Desktop default");
});
