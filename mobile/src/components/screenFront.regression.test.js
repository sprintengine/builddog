const assert = require("node:assert/strict");
const { test } = require("node:test");
const { SCREEN_SLIDE_MS, slideLeft } = require("../../.mobile-test-build/mobile/src/components/screenFront.js");

test("a light that is found during the screen's slide waits for the rest of it, and one found later does not", () => {
  const cameAt = 10_000;
  assert.equal(slideLeft(cameAt, cameAt), SCREEN_SLIDE_MS);
  assert.equal(slideLeft(cameAt + 120, cameAt), SCREEN_SLIDE_MS - 120);
  assert.equal(slideLeft(cameAt + SCREEN_SLIDE_MS, cameAt), 0);
  assert.equal(slideLeft(cameAt + 60_000, cameAt), 0);
  // The phone's clock was set back meanwhile: no longer than one slide.
  assert.equal(slideLeft(cameAt - 60_000, cameAt), SCREEN_SLIDE_MS);
});
