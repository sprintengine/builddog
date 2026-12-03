/* global __dirname */
const assert = require("node:assert/strict");
const path = require("node:path");
const test = require("node:test");

const buildRoot = path.resolve(__dirname, "../../../.mobile-test-build/mobile");
const {
  isTrayAlertRow,
  orderTrayAlerts,
  resolveActiveTrayAlertId,
} = require(path.join(buildRoot, "src/features/conversations/composerTrayLogic.js"));

test("isTrayAlertRow includes warning and error notices and excludes neutral or grouped message rows", () => {
  assert.equal(isTrayAlertRow({ tone: "warn" }), true);
  assert.equal(isTrayAlertRow({ tone: "error" }), true);
  assert.equal(isTrayAlertRow({ tone: "neutral" }), false);
  assert.equal(isTrayAlertRow({}), false);
  assert.equal(isTrayAlertRow({ tone: "warn", group: true }), false);
  assert.equal(isTrayAlertRow({ tone: "error", group: true }), false);
});

test("orderTrayAlerts puts errors ahead of warnings while preserving order within each tone", () => {
  const ordered = orderTrayAlerts([
    { id: "cache", tone: "warn" },
    { id: "notice", tone: "error" },
    { id: "dictation", tone: "error" },
  ]);
  assert.deepEqual(
    ordered.map((entry) => entry.id),
    ["notice", "dictation", "cache"],
  );
});

test("resolveActiveTrayAlertId surfaces newly arrived notices by severity and preserves user selection once seen", () => {
  const cache = { id: "cache", tone: "warn" };
  const limit = { id: "limit", tone: "warn" };
  const notice = { id: "notice", tone: "error" };
  const dictation = { id: "dictation", tone: "error" };

  assert.equal(resolveActiveTrayAlertId([], null, new Set()), null);
  assert.equal(resolveActiveTrayAlertId([cache], null, new Set()), "cache");
  assert.equal(resolveActiveTrayAlertId([cache, limit], "cache", new Set(["cache"])), "limit");
  assert.equal(resolveActiveTrayAlertId([notice, cache], "cache", new Set(["cache"])), "notice");
  assert.equal(resolveActiveTrayAlertId([notice, cache], "cache", new Set(["notice", "cache"])), "cache");
  assert.equal(resolveActiveTrayAlertId([notice, dictation, cache], "notice", new Set(["notice", "cache"])), "dictation");
  assert.equal(resolveActiveTrayAlertId([notice, cache, limit], "notice", new Set(["notice", "cache"])), "notice");
  assert.equal(resolveActiveTrayAlertId([cache], "notice", new Set(["notice", "cache"])), "cache");
});

test("three warnings and an error share one warning area: the error shows, and the switcher lists all four", () => {
  const rows = [
    { id: "cache", tone: "warn" },
    { id: "limit", tone: "warn" },
    { id: "away", tone: "warn" },
    { id: "notice", tone: "error" },
  ];
  const alerts = rows.filter(isTrayAlertRow);
  const ordered = orderTrayAlerts(alerts);
  assert.equal(alerts.length, 4);
  assert.equal(resolveActiveTrayAlertId(ordered, null, new Set()), "notice");
  assert.deepEqual(
    ordered.map((entry) => entry.id),
    ["notice", "cache", "limit", "away"],
  );
});
