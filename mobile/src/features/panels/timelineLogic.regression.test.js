/* global __dirname */
// A surface panel's Timeline on the phone: what a screen reader hears, when an
// item counts up, when new items come into view, and that the phone's build
// reads the same layout as the window, at the cap as well.
const assert = require("node:assert/strict");
const path = require("node:path");
const { test } = require("node:test");

const buildRoot = path.resolve(__dirname, "../../../.mobile-test-build");
const { atEnd, staysAtEnd, timelineCountsFrom, timelineSpoken, timelineStart, timelineTook } = require(
  path.join(buildRoot, "mobile/src/features/panels/timelineLogic.js"),
);
const { timelineEntries, timelineList, timelineModel } = require(path.join(buildRoot, "src/shared/timeline-layout.js"));

test("a screen reader hears how an item stands in words, and what it changed", () => {
  assert.equal(
    timelineSpoken({ key: "a", title: "Run the test", state: "failed", description: "Timed out", added: 1, removed: 45, startedAt: 0, endedAt: 60_000 }),
    "Run the test, Failed, Timed out, 1 line added, 45 lines removed, 1m",
  );
  assert.equal(timelineSpoken({ key: "a", title: "A note" }), "A note");
});

test("only an item that runs and has not ended counts up", () => {
  assert.equal(timelineCountsFrom({ key: "a", title: "A", state: "running", startedAt: 5 }), 5);
  assert.equal(timelineCountsFrom({ key: "a", title: "A", state: "running", startedAt: 5, endedAt: 9 }), undefined);
  assert.equal(timelineCountsFrom({ key: "a", title: "A", state: "done", startedAt: 5 }), undefined);
  assert.equal(timelineTook({ key: "a", title: "A", startedAt: 9_000, endedAt: 0 }), "0.1s", "an end before the start is no time");
});

test("new items come into view only for someone who is at the end", () => {
  assert.equal(atEnd({ offset: 480, height: 500, content: 1000 }), true);
  assert.equal(atEnd({ offset: 200, height: 500, content: 1000 }), false);
  assert.equal(atEnd({ offset: 0, height: 500, content: 300 }), true, "it all fits");
  assert.equal(atEnd({ offset: 0, height: 500, content: 0 }), false, "nothing is laid out yet, so a long list starts at its top");
});

test("rows that grow as they are drawn do not count as leaving the end, and a move up does", () => {
  assert.equal(staysAtEnd(true, 400, { offset: 500, height: 500, content: 1600 }), true, "the end moved, not the person");
  assert.equal(staysAtEnd(true, 500, { offset: 400, height: 500, content: 1600 }), false);
  assert.equal(staysAtEnd(false, 300, { offset: 400, height: 500, content: 1600 }), false);
  assert.equal(staysAtEnd(false, 300, { offset: 490, height: 500, content: 1000 }), true, "back at the end");
});

test("a list that starts part of the way down takes in earlier rows when a fold or a shorter list takes rows away", () => {
  const items = [
    ...Array.from({ length: 153 }, (_, at) => ({ key: `i${at}`, title: "Step" })),
    { key: "side", kind: "branch", title: "Side line" },
    ...Array.from({ length: 45 }, (_, at) => ({ key: `s${at}`, branch: "side", title: "Step" })),
    { key: "last", title: "Step" },
  ];
  const model = timelineModel(items);
  const open = timelineList(timelineEntries(model, new Set()));
  const folded = timelineList(timelineEntries(model, new Set(["side"])));
  assert.deepEqual([open.length, folded.length], [200, 155]);
  const start = timelineStart(150, open.length, folded.length);
  assert.equal(folded.length - start, 50, "the fold leaves a view's worth of rows");
  assert.ok(folded.slice(start).some((row) => row.entry.item.key === "side"), "with the header that was pressed");
  // Opened again, and as items arrive, the rows that are held stay held.
  assert.equal(timelineStart(start, folded.length, open.length), start);
  assert.equal(timelineStart(150, 200, 260), 150);

  assert.equal(timelineStart(150, 200, 100), 50, "a shorter list");
  assert.equal(timelineStart(150, 200, 20), 0, "a list that is held whole");
  assert.equal(timelineStart(196, 200, 200), 196, "a list started beside a row near the end stays there");
});

test("two thousand items become the list's rows, with bad data on the main line", () => {
  const items = Array.from({ length: 2000 }, (_, at) => ({ key: `i${at}`, title: `Step ${at}`, branch: at % 2 ? "nowhere" : undefined }));
  const rows = timelineList(timelineEntries(timelineModel(items), new Set()));
  assert.equal(rows.length, 2000);
  assert.ok(rows.every((row) => row.indent === 0));
});
