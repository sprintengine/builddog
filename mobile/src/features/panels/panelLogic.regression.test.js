/* global __dirname */
// The rules that the phone draws a surface panel by: which panels a desktop
// offers it, which components it draws, and the values that its controls
// send back, which are the window's.
const assert = require("node:assert/strict");
const path = require("node:path");
const { test } = require("node:test");

const buildRoot = path.resolve(__dirname, "../../../.mobile-test-build");
const {
  PHONE_DRAWN_COMPONENTS,
  decodeAgentChoice,
  encodeAgentChoice,
  isAwayItem,
  nextSort,
  phoneDraws,
  pickedAgentChoice,
  sliderIndex,
  sliderStops,
  sliderValue,
  surfacePanelsOf,
  toggledSelection,
  visibleColumns,
  visibleTreeRows,
  withinBounds,
} = require(path.join(buildRoot, "mobile/src/features/panels/panelLogic.js"));
const { COMPONENT_CATALOG } = require(
  path.join(buildRoot, "packages/extension-sdk/src/components/catalog.js"),
);

test("the phone lists only the panels that are surfaces, in the order the extensions give them", () => {
  const panels = surfacePanelsOf({
    extensions: [
      {
        id: "local.tasks",
        extension: { contributes: { panels: [
          { id: "board", title: "Board", ui: "surface" },
          { id: "page", title: "Its own page", ui: "page" },
        ] } },
      },
      { id: "local.empty", extension: { contributes: {} } },
      { id: "local.notes", extension: { contributes: { panels: [{ id: "notes", title: "Notes", ui: "surface" }] } } },
    ],
  });
  assert.deepEqual(
    panels.map((panel) => [panel.extensionId, panel.panelId, panel.title]),
    [
      ["local.tasks", "board", "Board"],
      ["local.notes", "notes", "Notes"],
    ],
  );
  assert.equal(new Set(panels.map((panel) => panel.key)).size, 2, "each row has a key of its own");
});

test("the phone draws every component of catalogue 7 by a view of its own, except those that their parent draws", () => {
  const drawnByParent = new Set(["Lane", "LaneFoot", "BoardCard", "Tab", "MenuItem"]);
  // Pinned to catalogue 7: a newer catalogue's components are drawn as a sentence until the phone gains a view.
  const seven = Object.entries(COMPONENT_CATALOG)
    .filter(([name, entry]) => entry.since <= 7 && !drawnByParent.has(name))
    .map(([name]) => name);
  const missing = seven.filter((name) => !phoneDraws(name));
  assert.deepEqual(missing, [], `the phone draws no view for ${missing.join(", ")}`);
  for (const name of drawnByParent) assert.equal(phoneDraws(name), false, `${name} is drawn by its parent`);
  assert.equal(phoneDraws("Timeline"), true, "a Timeline is drawn from catalogue 10");
  assert.equal(phoneDraws("Chart"), false, "a component the phone does not know is a sentence");
  assert.equal(new Set(PHONE_DRAWN_COMPONENTS).size, PHONE_DRAWN_COMPONENTS.length);
});

test("a tapped table row is selected alone in single mode, and toggled in multiple mode", () => {
  assert.deepEqual(toggledSelection(["a"], "b", "single"), ["b"]);
  assert.deepEqual(toggledSelection(["a"], "a", "single"), ["a"], "a tap on the selected row keeps it, as a click does");
  assert.deepEqual(toggledSelection(["a"], "b", "multiple"), ["a", "b"]);
  assert.deepEqual(toggledSelection(["a", "b"], "a", "multiple"), ["b"]);
});

test("a sortable column sorts ascending first and the other way round on a second press", () => {
  assert.deepEqual(nextSort(undefined, "name"), { column: "name", direction: "asc" });
  assert.deepEqual(nextSort({ column: "name", direction: "asc" }, "name"), { column: "name", direction: "desc" });
  assert.deepEqual(nextSort({ column: "name", direction: "desc" }, "name"), { column: "name", direction: "asc" });
  assert.deepEqual(nextSort({ column: "age", direction: "asc" }, "name"), { column: "name", direction: "asc" });
});

test("a narrow table drops the columns that hide below its width, and always keeps one", () => {
  const columns = [{ key: "a" }, { key: "b", hideBelow: "md" }, { key: "c", hideBelow: "sm" }];
  assert.deepEqual(visibleColumns(columns, 400).map((column) => column.key), ["a", "c"]);
  assert.deepEqual(visibleColumns(columns, 300).map((column) => column.key), ["a"]);
  assert.deepEqual(visibleColumns([{ key: "only", hideBelow: "md" }], 100).map((column) => column.key), ["only"]);
});

test("a slider moves on its stops and sends values without floating point dust", () => {
  const stops = sliderStops(0, 1, 0.1);
  assert.equal(stops.count, 11);
  assert.equal(sliderValue(stops, 3), 0.3);
  assert.equal(sliderIndex(stops, 0.34), 3);
  assert.equal(sliderValue(stops, 99), 1, "a stop past the end is the end");
  const fine = sliderStops(0, 1_000_000, 1);
  assert.ok(fine.count <= 1001, "a step finer than the track can show is widened");
});

test("a moment is brought inside its bounds on a whole minute, or refused when no minute fits", () => {
  const minute = 60_000;
  assert.equal(withinBounds(5 * minute, 10 * minute + 1, undefined), 11 * minute);
  assert.equal(withinBounds(20 * minute, undefined, 15 * minute - 1), 14 * minute);
  assert.equal(withinBounds(12 * minute, 10 * minute, 15 * minute), 12 * minute);
  assert.equal(withinBounds(12 * minute, 12 * minute + 20_000, 12 * minute + 40_000), null);
});

test("a tree shows each open item's children, and a loading row for children that are not here yet", () => {
  const items = [
    { key: "src", label: "src", children: [{ key: "app", label: "app.ts" }] },
    { key: "docs", label: "docs", hasChildren: true },
  ];
  const shut = visibleTreeRows(items, new Set(), "Loading");
  assert.deepEqual(shut.map((row) => row.item.key), ["src", "docs"]);
  const open = visibleTreeRows(items, new Set(["src", "docs"]), "Loading");
  assert.deepEqual(open.map((row) => [row.item.label, row.depth]), [
    ["src", 0],
    ["app.ts", 1],
    ["docs", 0],
    ["Loading", 1],
  ]);
  assert.equal(open[3].loading, true);
});

test("an agent choice keeps its effort on another model of the same runtime, and drops it on another runtime", () => {
  const current = { cli: "claude-code", model: "opus", effort: "high" };
  assert.deepEqual(pickedAgentChoice(current, "claude-code", "sonnet"), { cli: "claude-code", model: "sonnet", effort: "high" });
  assert.deepEqual(pickedAgentChoice(current, "codex", null), { cli: "codex" });
  // With no choice of the panel's, the first pick is the person's alone.
  assert.deepEqual(pickedAgentChoice(null, "claude-code", "opus"), { cli: "claude-code", model: "opus" });
  assert.deepEqual(decodeAgentChoice(encodeAgentChoice(current)), current);
  assert.equal(decodeAgentChoice(""), null);
});

test("only a merged door's item whose server is out of reach is drawn dimmed", () => {
  assert.equal(isAwayItem({ type: "BoardCard", props: { $away: true, title: "Ship it" }, children: [] }), true);
  assert.equal(isAwayItem({ type: "BoardCard", props: { title: "Ship it" }, children: [] }), false);
  assert.equal(isAwayItem({ type: "ListItem", props: { $away: "yes" }, children: [] }), false);
});
