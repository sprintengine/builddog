/* global __dirname, Buffer */
// The rules that the phone's doors follow: which doors a desktop offers and
// in what order, how a rail glyph is read, what a door's navigation may hold,
// the page that holds a door's frame, and which loads that page may make.
const assert = require("node:assert/strict");
const path = require("node:path");
const { test } = require("node:test");

const buildRoot = path.resolve(__dirname, "../../../.mobile-test-build");
const {
  createDoorNavigationGate,
  doorDeliverScript,
  doorNavGroups,
  doorPageHtml,
  doorTheme,
  doorThemeId,
  doorsOf,
  doorNavSpoken,
  readDoorNav,
  readRailIcon,
} = require(path.join(buildRoot, "mobile/src/features/doors/doorLogic.js"));

const extension = (id, name, doors, revision = "r1") => ({
  id,
  revision,
  extension: { name, contributes: { doors } },
});

test("the doors are listed as the desktop's rail orders them: by extension name, then key, then place", () => {
  const doors = doorsOf({
    extensions: [
      extension("zeta.notes", "Notes", [{ id: "notes", title: "Notes", entry: "n.js" }]),
      extension("sprintengine.canvas", "Canvas", [
        { id: "boards", title: "Canvas", entry: "c.js", railIcon: "rail.svg", sidebar: true },
        { id: "help", title: "Canvas help", entry: "h.js" },
      ]),
      extension("other.panels", "Panels", []),
    ],
    failures: {},
  });
  assert.deepEqual(
    doors.map((door) => [door.extensionId, door.doorId, door.title, door.sidebar, door.railIcon]),
    [
      ["sprintengine.canvas", "boards", "Canvas", true, true],
      ["sprintengine.canvas", "help", "Canvas help", false, false],
      ["zeta.notes", "notes", "Notes", false, false],
    ],
  );
  assert.equal(doors[0].revision, "r1");
});

test("a door that the desktop draws from what its worker sends is a surface door, which needs no WebView", () => {
  const doors = doorsOf({
    extensions: [
      extension("local.tasks", "Tasks", [
        { id: "tasks", title: "My tasks", ui: "surface", sidebar: true },
        { id: "frame", title: "Frame", entry: "f.js", ui: "html" },
      ]),
    ],
    failures: {},
  });
  assert.deepEqual(
    doors.map((door) => [door.doorId, door.surface, door.sidebar]),
    [
      ["tasks", true, true],
      ["frame", false, false],
    ],
  );
});

test("a frame door that keeps its list in the sidebar and has its worker set it joins the owner's machines", () => {
  const doors = doorsOf({
    extensions: [
      extension("sprintengine.canvas", "Canvas", [
        { id: "boards", title: "Canvas", entry: "f.js", ui: "html", sidebar: true, sidebarFromWorker: true },
        { id: "frame", title: "Frame", entry: "f.js", ui: "html", sidebar: true },
        { id: "nolist", title: "No list", entry: "f.js", ui: "html", sidebarFromWorker: true },
        { id: "tasks", title: "Tasks", ui: "surface", sidebar: true, sidebarFromWorker: true },
      ]),
    ],
    failures: {},
  });
  assert.deepEqual(
    doors.map((door) => [door.doorId, door.joinsFrames]),
    [
      ["boards", true],
      ["frame", false],
      ["nolist", false],
      ["tasks", false],
    ],
  );
});

test("a surface door's merge declaration is read defensively, and a frame door has none", () => {
  const doors = doorsOf({
    extensions: [
      extension("sprintengine.board", "Sprint Engine", [
        { id: "tasks", title: "Tasks", ui: "surface", merge: { lists: ["/lanes/*", "lanes"], sum: ["/count"], extra: 1 } },
        { id: "plain", title: "Plain", ui: "surface" },
        { id: "broken", title: "Broken", ui: "surface", merge: "yes" },
        { id: "frame", title: "Frame", entry: "f.js", merge: { lists: ["/lanes/*"] } },
      ]),
    ],
    failures: {},
  });
  assert.deepEqual(
    doors.map((door) => [door.doorId, door.merge]),
    [
      ["tasks", { lists: ["/lanes/*"], sum: ["/count"] }],
      ["plain", null],
      ["broken", null],
      ["frame", null],
    ],
  );
});

test("a door without a usable id is left out, and one without a title reads as its id", () => {
  const doors = doorsOf({ extensions: [extension("x", "X", [{ id: "" }, { id: "plain", entry: "p.js" }])], failures: {} });
  assert.deepEqual(doors.map((door) => door.title), ["plain"]);
});

const svgUrl = (svg) => `data:image/svg+xml;base64,${Buffer.from(svg, "utf8").toString("base64")}`;

test("a rail glyph is read out of its data URL and keeps only what draws", () => {
  const icon = readRailIcon({
    kind: "railIcon",
    src: svgUrl('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><script>alert(1)</script><image href="https://example.com/x.png"/><rect width="24" height="24" fill="#7c5cff"/><text>Ünïcode</text></svg>'),
  });
  assert.ok(icon);
  assert.match(icon.svg, /<rect/u);
  assert.doesNotMatch(icon.svg, /script|image|example\.com/u);
  assert.match(icon.svg, /Ünïcode/u);
});

test("anything but an SVG data URL is no glyph", () => {
  assert.equal(readRailIcon({ kind: "railIcon", src: "https://example.com/rail.svg" }), null);
  assert.equal(readRailIcon({ kind: "theme", src: svgUrl("<svg/>") }), null);
  assert.equal(readRailIcon({ kind: "railIcon", src: "data:image/svg+xml;base64,@@@" }), null);
  assert.equal(readRailIcon(null), null);
});

test("a door's navigation is read row by row, and a row without an id or a label is left out", () => {
  const nav = readDoorNav({
    items: [
      { id: "a", label: "Export flow", detail: "Changed today", section: "mobile", menu: [{ id: "rename", label: "Rename" }, { id: "delete", label: "Delete", danger: true }, { label: "No id" }] },
      { id: "a", label: "The same id again" },
      { id: "b" },
      { label: "No id" },
      { id: "c", label: "Pairing", section: 4 },
    ],
    selected: "c",
    create: { label: "New board" },
  });
  assert.deepEqual(nav, {
    items: [
      { id: "a", label: "Export flow", detail: "Changed today", section: "mobile", menu: [{ id: "rename", label: "Rename" }, { id: "delete", label: "Delete", danger: true }] },
      { id: "c", label: "Pairing" },
    ],
    selected: "c",
    create: { label: "New board" },
  });
  assert.equal(readDoorNav({ items: [{ id: "a", label: "A" }], selected: "gone" }).selected, null);
  assert.equal(readDoorNav({ items: "nope" }), null);
  assert.equal(readDoorNav(null), null);
});

test("a row keeps its progress when it counts something", () => {
  const read = (progress) => readDoorNav({ items: [{ id: "a", label: "A", progress }] }).items[0].progress;
  assert.deepEqual(read({ done: 5, inReview: 1, remaining: 3 }), { done: 5, inReview: 1, inProgress: 0, remaining: 3 });
  assert.equal(read({ done: 0 }), undefined);
  assert.equal(read("half"), undefined);
});

test("rows with no section come first, then each heading in the order it first comes", () => {
  const groups = doorNavGroups([
    { id: "1", label: "One", section: "b" },
    { id: "2", label: "Two" },
    { id: "3", label: "Three", section: "a" },
    { id: "4", label: "Four", section: "b" },
  ]);
  assert.deepEqual(groups.map((group) => [group.section, group.items.map((item) => item.id)]), [
    [null, ["2"]],
    ["b", ["1", "4"]],
    ["a", ["3"]],
  ]);
});

test("a door is drawn in BuildDog's own theme for the phone's scheme, with the desktop's colours for it", () => {
  assert.equal(doorThemeId(true), "builddog-dark");
  assert.equal(doorThemeId(false), "builddog-light");
  const light = doorTheme("builddog-light");
  assert.equal(light.colorScheme, "light");
  assert.ok(light.tokens["--bg-surface"]);
});

test("the page holds the frame's document as text, under the frame's own policy, and runs no script of its own", () => {
  const frame = '<!doctype html><html><head></head><body><script>post("</textarea><script>x()</script>")</script></body></html>';
  const page = doorPageHtml(frame, doorTheme("builddog-dark"));
  assert.match(page, /http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline' blob:/u);
  assert.match(page, /frame-src 'none'/u);
  assert.doesNotMatch(page, /<script/u);
  assert.equal(page.split("</textarea>").length, 2);
  assert.match(page, /&lt;\/textarea&gt;/u);
});

test("a message is handed to the frame as a literal, its line separators escaped", () => {
  const script = doorDeliverScript({ se: 1, kind: "evt", payload: { text: "a b c" } });
  assert.ok(!script.includes(" ") && !script.includes(" "));
  assert.match(script, /^window\.__door && window\.__door\(\{/u);
});

test("the page loads once, its frame loads only the document it writes in, and nothing else loads", () => {
  const gate = createDoorNavigationGate();
  assert.equal(gate.allowRequest({ url: "about:blank", isTopFrame: true }), true);
  assert.equal(gate.allowRequest({ url: "about:srcdoc", isTopFrame: false }), true);
  assert.equal(gate.allowRequest({ url: "https://example.com/", isTopFrame: false }), false);
  assert.equal(gate.allowRequest({ url: "about:blank", isTopFrame: true }), false);
  assert.equal(gate.allowRequest({ url: "https://example.com/" }), false);
  assert.equal(gate.noteLoadStart(), "initial");
  assert.equal(gate.noteLoadStart(), "unauthorized");
});

test("a joined row is spoken with every machine's count, not one machine's words", () => {
  assert.equal(
    doorNavSpoken({ id: "*", label: "All tasks", detail: "1 of 2 done", progress: { done: 2, remaining: 2 } }),
    "All tasks, 2 of 4 done",
  );
  assert.equal(doorNavSpoken({ id: "a", label: "A", detail: "No tasks yet", progress: { done: 0 } }), undefined);
});
