/* global __dirname */
const assert = require("node:assert/strict");
const path = require("node:path");
const test = require("node:test");

const build = path.resolve(__dirname, "../../.mobile-test-build/mobile/src/components");
const { dragsAcross, dragsDown, sheetGoes, sheetOffset, toastGoes } = require(path.join(build, "dragAwayLogic.js"));
const { toastArrives, toastLeaves, TOASTS_WAITING } = require(path.join(build, "toastQueue.js"));

test("a sheet follows the finger down, hardly gives going up, and goes on a throw or a long pull", () => {
  assert.equal(dragsDown(0, 4), false);
  assert.equal(dragsDown(2, 20), true);
  assert.equal(dragsDown(30, 20), false);
  assert.equal(sheetOffset(80), 80);
  assert.equal(sheetOffset(-600), -12);
  assert.equal(sheetGoes(40, 0.1, 400), false);
  assert.equal(sheetGoes(40, 1.2, 400), true);
  assert.equal(sheetGoes(200, 0, 400), true);
  // Pulled far down and flicked back up: the person changed their mind.
  assert.equal(sheetGoes(200, -1.2, 400), false);
});

test("a toast goes the way it is swiped, and comes back from a short push", () => {
  assert.equal(dragsAcross(12, 3), true);
  assert.equal(dragsAcross(3, 12), false);
  assert.equal(toastGoes(20, 0, 340), 0);
  assert.equal(toastGoes(-160, 0, 340), -1);
  assert.equal(toastGoes(30, 1, 340), 1);
  assert.equal(toastGoes(160, -1, 340), 0);
});

const toast = (id, title, undo = false) => ({ id, title, ...(undo ? { action: { label: "Undo" } } : {}) });

test("a toast with an Undo stays until it goes, and the next waits behind it", () => {
  let toasts = toastArrives([], toast(1, "Settled", true));
  toasts = toastArrives(toasts, toast(2, "Copied"));
  assert.deepEqual(toasts.map((each) => each.id), [1, 2]);
  assert.deepEqual(toastLeaves(toasts, 1).map((each) => each.id), [2]);
});

test("a plain toast gives way to the newest", () => {
  assert.deepEqual(toastArrives([toast(1, "Saved")], toast(2, "Copied")).map((each) => each.id), [2]);
});

test("a full queue drops a plain toast before one with an Undo, and says the same words once", () => {
  let toasts = [toast(1, "Settled", true)];
  toasts = toastArrives(toasts, toast(2, "Snoozed", true));
  toasts = toastArrives(toasts, toast(3, "Copied"));
  assert.equal(toastArrives(toasts, toast(9, "Copied")).length, toasts.length);
  toasts = toastArrives(toasts, toast(4, "Saved"));
  toasts = toastArrives(toasts, toast(5, "Sent"));
  assert.equal(toasts.length, TOASTS_WAITING + 1);
  assert.deepEqual(toasts.map((each) => each.id), [1, 2, 4, 5]);
});
