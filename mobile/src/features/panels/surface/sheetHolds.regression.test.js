const assert = require("node:assert/strict");
const { test } = require("node:test");
const { SHEET_GONE_MS, createSheetHolds } = require("../../../../.mobile-test-build/mobile/src/features/panels/surface/sheetHolds.js");

test("a sheet waits until every sheet inside it is gone, and never for good", (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  let anyUp = false;
  const holds = createSheetHolds((up) => {
    anyUp = up;
  });
  const picker = {};
  const dialog = {};

  holds.up(picker);
  holds.up(dialog);
  holds.leaving(picker);
  holds.gone(picker);
  assert.equal(anyUp, true, "the dialog is still up");
  holds.leaving(dialog);
  assert.equal(anyUp, true, "the dialog is still sliding away");
  holds.gone(dialog);
  assert.equal(anyUp, false);

  // It opens again before word of its first close arrives.
  holds.up(picker);
  holds.leaving(picker);
  holds.up(picker);
  holds.gone(picker);
  t.mock.timers.tick(SHEET_GONE_MS);
  assert.equal(anyUp, true, "it shows again");

  // It is unmounted, or iOS never reports it.
  holds.leaving(picker);
  t.mock.timers.tick(SHEET_GONE_MS - 1);
  assert.equal(anyUp, true);
  t.mock.timers.tick(1);
  assert.equal(anyUp, false);
});
