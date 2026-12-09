// A surface panel's board on the phone, as rules: where each card is drawn,
// where a move puts it, and where a card that the person drags would land.
// The board sends one `onMove` for each move (a drop, a "Move to" from the
// card's menu, or a move that a screen reader asks for), with the card, the
// lane it leaves, the lane it enters and its place there, as the window's
// board does. The reader draws the move at once as a pending edit, so the
// board keeps no moves of its own. No react-native import.

import type { ComponentChild, ComponentNode } from "../../../../packages/extension-sdk/src/components/tree";

/** A move as `onMove` hears it: `index` is the card's place in its new lane, the card left out. */
export type BoardMove = { cardId: string; fromLaneId: string; toLaneId: string; index: number };

const isNode = (child: ComponentChild, type: string): child is ComponentNode =>
  typeof child === "object" && child.type === type;

// not-copy: a component type name that code compares, not words.
const LANE = "Lane";

export const lanesOf = (board: ComponentNode): ComponentNode[] =>
  board.children.filter((child): child is ComponentNode => isNode(child, LANE));

export const cardsOf = (lane: ComponentNode): ComponentNode[] =>
  lane.children.filter((child): child is ComponentNode => isNode(child, "BoardCard"));

export const laneFeetOf = (lane: ComponentNode): ComponentNode[] =>
  lane.children.filter((child): child is ComponentNode => isNode(child, "LaneFoot"));

export const laneIdOf = (lane: ComponentNode): string => String(lane.props.id);
export const cardIdOf = (card: ComponentNode): string => String(card.props.id);
export const accepts = (lane: ComponentNode): boolean => lane.props.acceptsDrop !== false;

/** Where a card is drawn: its lane and its place there. */
export function locateCard(lanes: readonly ComponentNode[], id: string): { lane: ComponentNode; index: number } | null {
  for (const lane of lanes) {
    const index = cardsOf(lane).findIndex((card) => cardIdOf(card) === id);
    if (index >= 0) return { lane, index };
  }
  return null;
}

/** The lanes with a move applied: where the card lands, for saying so. */
export function applyBoardMove(lanes: readonly ComponentNode[], move: BoardMove): ComponentNode[] {
  const from = locateCard(lanes, move.cardId);
  if (!from || !lanes.some((lane) => laneIdOf(lane) === move.toLaneId)) return [...lanes];
  const card = cardsOf(from.lane)[from.index]!;
  return lanes.map((lane) => {
    const own = laneIdOf(lane);
    if (own !== laneIdOf(from.lane) && own !== move.toLaneId) return lane;
    const cards = cardsOf(lane).filter((each) => cardIdOf(each) !== move.cardId);
    if (own === move.toLaneId) cards.splice(Math.max(0, Math.min(move.index, cards.length)), 0, card);
    const rest = lane.children.filter((child) => !isNode(child, "BoardCard"));
    return { ...lane, children: [...cards, ...rest] };
  });
}

/**
 * A move that the person made against the lanes as drawn, with the lane it
 * leaves read from them; null when the card is not drawn, or when the move
 * would leave it where it is drawn.
 */
export function boardMove(lanes: readonly ComponentNode[], cardId: string, toLaneId: string, index: number): BoardMove | null {
  const from = locateCard(lanes, cardId);
  const target = lanes.find((lane) => laneIdOf(lane) === toLaneId);
  if (!from || !target || !accepts(target)) return null;
  if (laneIdOf(from.lane) === toLaneId && from.index === index) return null;
  return { cardId, fromLaneId: laneIdOf(from.lane), toLaneId, index };
}

export type StepDirection = "up" | "down" | "before" | "after";

/**
 * A step that a screen reader asks for, as the window's Alt and an arrow key
 * make it: up and down in the card's lane, or to the same place in the
 * nearest lane before or after it that takes cards.
 */
export function stepMove(lanes: readonly ComponentNode[], cardId: string, direction: StepDirection): BoardMove | null {
  const at = locateCard(lanes, cardId);
  if (!at) return null;
  if (direction === "up" || direction === "down") {
    const index = at.index + (direction === "up" ? -1 : 1);
    if (!accepts(at.lane) || index < 0 || index >= cardsOf(at.lane).length) return null;
    return boardMove(lanes, cardId, laneIdOf(at.lane), index);
  }
  const step = direction === "before" ? -1 : 1;
  for (let next = lanes.indexOf(at.lane) + step; next >= 0 && next < lanes.length; next += step) {
    const lane = lanes[next]!;
    if (!accepts(lane)) continue;
    return boardMove(lanes, cardId, laneIdOf(lane), Math.min(at.index, cardsOf(lane).length));
  }
  return null;
}

/** The steps a card can take now, for the actions offered to a screen reader. */
export function availableSteps(lanes: readonly ComponentNode[], cardId: string): StepDirection[] {
  return (["up", "down", "before", "after"] as const).filter((direction) => stepMove(lanes, cardId, direction) !== null);
}

/** The lanes that a card may be moved to from its menu: every other lane that takes cards. */
export function moveTargets(lanes: readonly ComponentNode[], cardId: string): { id: string; title: string }[] {
  const at = locateCard(lanes, cardId);
  if (!at) return [];
  return lanes
    .filter((lane) => lane !== at.lane && accepts(lane))
    .map((lane) => ({ id: laneIdOf(lane), title: String(lane.props.title ?? "") }));
}

/** "Move to" a lane: the end of it, as the window's menu puts it. */
export function moveToEnd(lanes: readonly ComponentNode[], cardId: string, toLaneId: string): BoardMove | null {
  const target = lanes.find((lane) => laneIdOf(lane) === toLaneId);
  return target ? boardMove(lanes, cardId, toLaneId, cardsOf(target).length) : null;
}

/** Where a lane and each of its cards sit on screen while a card is dragged. */
export type LaneGeometry = {
  id: string;
  x: number;
  width: number;
  accepts: boolean;
  /** The cards, top to bottom, in the order drawn: each one's middle line. */
  cardMiddles: number[];
};

/**
 * Where a dragged card would land: the lane under the finger, and how many
 * of that lane's cards sit above it. The count includes the dragged card when
 * it is in its own lane, as the window's drop indicator does. Null outside
 * every lane, and over a lane that refuses cards.
 */
export function dropTarget(lanes: readonly LaneGeometry[], x: number, y: number): { laneId: string; rawIndex: number } | null {
  const lane = lanes.find((each) => x >= each.x && x < each.x + each.width);
  if (!lane || !lane.accepts) return null;
  const rawIndex = lane.cardMiddles.filter((middle) => middle < y).length;
  return { laneId: lane.id, rawIndex };
}

/** The move a drop makes: the indicator's place counts the card itself while it is in its own lane. */
export function dropMove(
  lanes: readonly ComponentNode[],
  cardId: string,
  target: { laneId: string; rawIndex: number },
): BoardMove | null {
  const from = locateCard(lanes, cardId);
  if (!from) return null;
  const index = laneIdOf(from.lane) === target.laneId && target.rawIndex > from.index ? target.rawIndex - 1 : target.rawIndex;
  return boardMove(lanes, cardId, target.laneId, index);
}

/** How far a finger may wander from where it pressed before a held card counts as dragged. */
export const DRAG_SLOP = 8;

/** Within this many points of the board's edge, a dragged card scrolls the board. */
export const EDGE_SCROLL_ZONE = 40;

/** How far the board scrolls each frame while a dragged card is held at its edge. */
export const EDGE_SCROLL_STEP = 12;

/** Which way the board scrolls for a finger at `x`, between its edges: -1, 0 or 1. */
export function edgeScroll(x: number, left: number, right: number): -1 | 0 | 1 {
  if (x < left + EDGE_SCROLL_ZONE) return -1;
  if (x > right - EDGE_SCROLL_ZONE) return 1;
  return 0;
}
