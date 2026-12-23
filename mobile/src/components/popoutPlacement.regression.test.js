const assert = require("node:assert/strict");
const { test } = require("node:test");
const {
  placePopout,
  popoutParts,
  POPOUT_GAP,
  POPOUT_MARGIN,
  POPOUT_MAX_HEIGHT,
} = require("../../.mobile-test-build/mobile/src/components/popoutPlacement.js");

const screen = { width: 390, height: 844 };
const insets = { top: 47, left: 0, right: 0 };
const place = (button, extra = {}) =>
  placePopout({ button: { width: 36, height: 36, ...button }, screen, insets, align: "left", width: 250, ...extra });

test("a pop-out stands above its button, from the button's left edge", () => {
  const at = place({ x: 24, y: 760 });
  assert.equal(at.left, 24);
  assert.equal(at.bottom, 844 - 760 + POPOUT_GAP);
  assert.equal(at.width, 250);
});

test("a right-aligned pop-out ends at its button's right edge", () => {
  const at = place({ x: 150, y: 760, width: 130 }, { align: "right", width: 240 });
  assert.equal(at.left + at.width, 280);
});

test("a pop-out is moved inside the margins and never past the safe area", () => {
  assert.equal(place({ x: 2, y: 760 }).left, POPOUT_MARGIN);
  const right = place({ x: 300, y: 760 });
  assert.equal(right.left + right.width, 390 - POPOUT_MARGIN);
  // Too wide on the left as well: the margin wins over the button's edge.
  assert.equal(place({ x: 40, y: 760, width: 60 }, { align: "right" }).left, POPOUT_MARGIN);
  const inset = place({ x: 0, y: 300 }, { insets: { top: 0, left: 47, right: 47 } });
  assert.equal(inset.left, 47 + POPOUT_MARGIN);
});

test("a pop-out wider than the screen takes the room between the margins", () => {
  const at = place({ x: 20, y: 500 }, { screen: { width: 280, height: 600 }, width: 304 });
  assert.equal(at.left, POPOUT_MARGIN);
  assert.equal(at.width, 280 - POPOUT_MARGIN * 2);
});

test("a pop-out is never taller than the room above its button", () => {
  assert.equal(place({ x: 24, y: 760 }).maxHeight, POPOUT_MAX_HEIGHT);
  const low = place({ x: 24, y: 300 });
  assert.equal(low.maxHeight, 300 - POPOUT_GAP - 47 - POPOUT_MARGIN);
  assert.equal(place({ x: 24, y: 40 }).maxHeight, 0);
});

const parts = (extra) =>
  popoutParts({ maxHeight: 387, headHeight: 54, footHeight: 170, headHasField: false, footStayed: false, ...extra });

test("the foot stays put while three rows have room over it, and scrolls with them otherwise", () => {
  assert.equal(parts({}).footStays, true);
  assert.equal(parts({ footHeight: 177 }).footStays, true);
  assert.equal(parts({ footHeight: 178 }).footStays, false);
  assert.equal(parts({ headHeight: 106 }).footStays, false, "a taller top leaves less room too");
  assert.equal(parts({ maxHeight: 300 }).footStays, false);
});

test("a foot that stays put may grow until two rows are left", () => {
  assert.equal(parts({ footStayed: true, footHeight: 225 }).footStays, true);
  assert.equal(parts({ footStayed: true, footHeight: 226 }).footStays, false);
});

test("the top joins the scroll in a low pop-out, unless it has a field", () => {
  assert.equal(parts({ maxHeight: 240 }).headStays, true);
  assert.equal(parts({ maxHeight: 239 }).headStays, false);
  assert.equal(parts({ maxHeight: 200, headHasField: true }).headStays, true);
  // A top that scrolls takes no room from the rows.
  assert.equal(parts({ maxHeight: 200, footHeight: 40 }).footStays, true);
});
