/* global __dirname */
const assert = require("node:assert/strict");
const path = require("node:path");
const { test } = require("node:test");

// What fingers on the picture of an agent's page do to the page, and where on
// the page they land.

const build = path.resolve(__dirname, "../../../.mobile-test-build/mobile/src/features/residents");
const touch = require(path.join(build, "touch.js"));
const { keyPress, typed } = require(path.join(build, "typing.js"));
const { createInputSender } = require(path.join(build, "inputSender.js"));

// A page of 1000 by 500 on a phone that is 400 wide: drawn at 0.4, 200 high, from 200 down.
const frame = { width: 1000, height: 500 };
const space = { width: 400, height: 600 };
const context = (more = {}) => ({ frame, space, zoom: touch.NO_ZOOM, control: true, ...more });

/** Fingers through a list of places, with what the page is sent. */
function gesture(places, more = {}) {
  let touching = touch.NOT_TOUCHING;
  let zoom = more.zoom ?? touch.NO_ZOOM;
  const events = [];
  const take = (step) => {
    touching = step.touching;
    zoom = step.zoom;
    events.push(...step.events);
  };
  for (const place of places) {
    const now = context({ ...more, zoom });
    if (place === "hold") take(touch.held(touching, now));
    else if (place === "up") take(touch.lifted(touching, now));
    else take(touch.touched(touching, place, now));
  }
  return { touching, zoom, events };
}

test("a point on the screen is a point in the page's own pixels", () => {
  assert.deepEqual(touch.fitted(frame, space), { scale: 0.4, x: 0, y: 200 });
  assert.deepEqual(touch.pagePoint({ x: 200, y: 300 }, frame, space, touch.NO_ZOOM), { x: 500, y: 250 });
  assert.deepEqual(touch.pagePoint({ x: 400, y: 400 }, frame, space, touch.NO_ZOOM), { x: 999, y: 499 });
  assert.equal(touch.pagePoint({ x: 200, y: 100 }, frame, space, touch.NO_ZOOM), null, "above the page");
});

test("a point is found through the zoom, and drawn where it was found", () => {
  const zoom = touch.heldZoom({ scale: 3, x: -350, y: -500 }, frame, space);
  const at = touch.pagePoint({ x: 123, y: 321 }, frame, space, zoom);
  const fit = touch.fitted(frame, space);
  assert.ok(Math.abs(zoom.x + zoom.scale * (fit.x + at.x * fit.scale) - 123) <= zoom.scale * fit.scale);
  assert.ok(Math.abs(zoom.y + zoom.scale * (fit.y + at.y * fit.scale) - 321) <= zoom.scale * fit.scale);
});

test("a tap is one click of the left button, a small slip included", () => {
  const { events } = gesture([[{ x: 200, y: 300 }], [{ x: 204, y: 303 }], "up"]);
  assert.deepEqual(events, [
    { kind: "pointer", type: "move", x: 500, y: 250 },
    { kind: "pointer", type: "down", x: 500, y: 250, button: "left", clicks: 1 },
    { kind: "pointer", type: "up", x: 500, y: 250, button: "left", clicks: 1 },
  ]);
});

test("a tap beside the page does nothing", () => {
  assert.deepEqual(gesture([[{ x: 200, y: 50 }], "up"]).events, []);
});

test("a long press is one right click, and lifting the finger adds nothing", () => {
  const { events } = gesture([[{ x: 200, y: 300 }], "hold", "up"]);
  assert.deepEqual(events.map((event) => [event.type, event.button]), [["move", undefined], ["down", "right"], ["up", "right"]]);
});

test("a drag scrolls the page against the finger, in the page's pixels, and never clicks", () => {
  const { events } = gesture([[{ x: 200, y: 300 }], [{ x: 200, y: 260 }], [{ x: 200, y: 240 }], "hold", "up"]);
  assert.deepEqual(events.map((event) => event.kind), ["wheel", "wheel"]);
  assert.deepEqual([events[0].x, events[0].y], [500, 250]);
  assert.equal(events[0].dy + events[1].dy, 150);
  assert.equal(Math.abs(events[0].dx), 0);
});

test("a drag on an enlarged picture scrolls the page by as much as the finger covers", () => {
  const zoom = touch.heldZoom({ scale: 2, x: -200, y: -300 }, frame, space);
  const { events } = gesture([[{ x: 200, y: 300 }], [{ x: 200, y: 220 }]], { zoom });
  assert.equal(events[0].dy, 100);
});

test("two fingers enlarge the picture about the place between them, and the page hears nothing", () => {
  const { events, zoom, touching } = gesture([
    [{ x: 150, y: 300 }],
    [{ x: 150, y: 300 }, { x: 250, y: 300 }],
    [{ x: 100, y: 300 }, { x: 300, y: 300 }],
    // One finger is lifted and the other moves on: still nothing for the page.
    [{ x: 100, y: 300 }],
    [{ x: 100, y: 200 }],
  ]);
  assert.deepEqual(events, []);
  assert.equal(zoom.scale, 2);
  assert.equal(zoom.x, -200);
  assert.equal(touching.kind, "spent");
});

test("the picture never leaves the space, and is never smaller than it fits", () => {
  assert.deepEqual(touch.heldZoom({ scale: 0.3, x: 90, y: 90 }, frame, space), { scale: 1, x: 0, y: 0 });
  assert.equal(touch.heldZoom({ scale: 2, x: 500, y: 0 }, frame, space).x, 0);
  assert.equal(touch.heldZoom({ scale: 2, x: -900, y: 0 }, frame, space).x, -400);
  // 400 high in a space of 600: it stands in the middle.
  assert.equal(touch.heldZoom({ scale: 2, x: 0, y: 77 }, frame, space).y, -300);
});

test("without control one finger moves the picture, and the page hears nothing", () => {
  const zoom = touch.heldZoom({ scale: 2, x: -100, y: 0 }, frame, space);
  const moved = gesture([[{ x: 200, y: 300 }], [{ x: 150, y: 300 }], "up"], { zoom, control: false });
  assert.equal(moved.zoom.x, -150);
  assert.deepEqual(moved.events, []);
  assert.deepEqual(gesture([[{ x: 200, y: 300 }], "hold", "up"], { control: false }).events, []);
});

test("pictures are asked for at the screen's own pixels, within what the server takes", () => {
  const limits = { min: 160, max: 2560 };
  assert.equal(touch.frameWidth(390, 3, limits), 1170);
  assert.equal(touch.frameWidth(20, 2, limits), 160);
  assert.equal(touch.frameWidth(1366, 3, limits), 2560);
});

test("what is typed goes as text, and what is taken back as backspaces", () => {
  assert.deepEqual(typed("", "a"), [{ kind: "text", text: "a" }]);
  assert.deepEqual(typed("ab", "a"), keyPress("Backspace"));
  // A corrected word: two characters go, and the right ones come.
  assert.deepEqual(typed("teh", "the "), [...keyPress("Backspace"), ...keyPress("Backspace"), { kind: "text", text: "he " }]);
  assert.deepEqual(typed("same", "same"), []);
});

test("an emoji is taken back whole, and a long paste is cut to what one event takes", () => {
  assert.deepEqual(typed("a🙂", "a"), keyPress("Backspace"));
  assert.deepEqual(typed("🙂", "🙃"), [...keyPress("Backspace"), { kind: "text", text: "🙃" }]);
  const pasted = typed("", "x".repeat(10_001));
  assert.deepEqual(pasted.map((event) => event.text.length), [10_000, 1]);
});

const settle = () => new Promise((resolve) => setImmediate(resolve));

test("input goes one call at a time and in order, with waiting scrolls added up", async () => {
  const calls = [];
  const sender = createInputSender(
    (events) => new Promise((answer) => calls.push({ events, answer })),
    () => assert.fail("nothing was refused"),
  );
  const wheel = (dy) => ({ kind: "wheel", x: 1, y: 1, dx: 0, dy });
  sender.push([{ kind: "text", text: "a" }]);
  sender.push([wheel(5)]);
  sender.push([wheel(7)]);
  sender.push(keyPress("Enter"));
  assert.equal(calls.length, 1);
  calls[0].answer(true);
  await settle();
  assert.deepEqual(calls[1].events, [wheel(12), ...keyPress("Enter")]);
});

test("one call carries at most what the server takes, and a refusal drops the rest", async () => {
  const sizes = [];
  let refused = 0;
  const sender = createInputSender(
    async (events) => {
      sizes.push(events.length);
      return sizes.length < 3;
    },
    () => (refused += 1),
  );
  // The first goes at once with all that it can carry.
  sender.push(typed("x".repeat(200), ""));
  await settle();
  assert.deepEqual(sizes, [100, 100, 100]);
  assert.equal(refused, 1);
  sender.push([{ kind: "text", text: "b" }]);
  await settle();
  assert.equal(sizes[3], 1, "what comes after a refusal is sent again");
});
