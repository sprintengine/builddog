/* global __dirname */
// A surface panel's board on the phone: the moves that a drop, a card's
// "Move to" and a screen reader's step make, which are the window's moves.
const assert = require("node:assert/strict");
const path = require("node:path");
const { test } = require("node:test");

const buildRoot = path.resolve(__dirname, "../../../.mobile-test-build/mobile");
const {
  applyBoardMove,
  availableSteps,
  cardsOf,
  dropMove,
  dropTarget,
  edgeScroll,
  moveTargets,
  moveToEnd,
  stepMove,
} = require(path.join(buildRoot, "src/features/panels/boardLogic.js"));

const card = (id) => ({ type: "BoardCard", props: { id, title: id.toUpperCase() }, children: [] });
const lane = (id, cards, props = {}) => ({
  type: "Lane",
  props: { id, title: id, ...props },
  children: [...cards.map(card), { type: "LaneFoot", props: {}, children: [] }],
});
const lanes = [lane("todo", ["a", "b", "c"]), lane("frozen", [], { acceptsDrop: false }), lane("done", ["d"])];
const ids = (each) => cardsOf(each).map((one) => one.props.id);

test("a step moves a card up and down its lane, and to the nearest lane either side that takes cards", () => {
  assert.deepEqual(stepMove(lanes, "b", "up"), { cardId: "b", fromLaneId: "todo", toLaneId: "todo", index: 0 });
  assert.deepEqual(stepMove(lanes, "b", "down"), { cardId: "b", fromLaneId: "todo", toLaneId: "todo", index: 2 });
  assert.equal(stepMove(lanes, "a", "up"), null, "the top card goes no higher");
  assert.deepEqual(
    stepMove(lanes, "c", "after"),
    { cardId: "c", fromLaneId: "todo", toLaneId: "done", index: 1 },
    "the lane that refuses cards is passed over, and the card keeps its place as far as the lane allows",
  );
  assert.equal(stepMove(lanes, "a", "before"), null);
  assert.deepEqual(availableSteps(lanes, "a"), ["down", "after"]);
});

test("a card's menu moves it to the end of each other lane that takes cards", () => {
  assert.deepEqual(moveTargets(lanes, "a"), [{ id: "done", title: "done" }]);
  assert.deepEqual(moveToEnd(lanes, "a", "done"), { cardId: "a", fromLaneId: "todo", toLaneId: "done", index: 1 });
  assert.equal(moveToEnd(lanes, "a", "frozen"), null);
});

test("a drop lands where the line was drawn, counting the card itself in its own lane", () => {
  const geometry = [
    { id: "todo", x: 0, width: 280, accepts: true, cardMiddles: [100, 200, 300] },
    { id: "frozen", x: 292, width: 280, accepts: false, cardMiddles: [] },
    { id: "done", x: 584, width: 280, accepts: true, cardMiddles: [100] },
  ];
  assert.deepEqual(dropTarget(geometry, 50, 250), { laneId: "todo", rawIndex: 2 });
  assert.equal(dropTarget(geometry, 300, 250), null, "a lane that refuses cards takes no drop");
  assert.equal(dropTarget(geometry, 900, 250), null, "past every lane is no drop");
  // Card a, held below card b: the line sits after b, which is place 1 once a is out of the lane.
  assert.deepEqual(dropMove(lanes, "a", { laneId: "todo", rawIndex: 2 }), { cardId: "a", fromLaneId: "todo", toLaneId: "todo", index: 1 });
  assert.equal(dropMove(lanes, "a", { laneId: "todo", rawIndex: 1 }), null, "a drop where the card already is moves nothing");
  assert.deepEqual(dropMove(lanes, "b", { laneId: "done", rawIndex: 0 }), { cardId: "b", fromLaneId: "todo", toLaneId: "done", index: 0 });
});

test("a move applied puts the card in its new place and keeps each lane's foot", () => {
  const moved = applyBoardMove(lanes, { cardId: "a", fromLaneId: "todo", toLaneId: "done", index: 0 });
  assert.deepEqual(ids(moved[0]), ["b", "c"]);
  assert.deepEqual(ids(moved[2]), ["a", "d"]);
  assert.equal(moved[2].children.at(-1).type, "LaneFoot");
});

test("a card held near the board's edge scrolls the board that way", () => {
  assert.equal(edgeScroll(10, 0, 390), -1);
  assert.equal(edgeScroll(380, 0, 390), 1);
  assert.equal(edgeScroll(200, 0, 390), 0);
});
