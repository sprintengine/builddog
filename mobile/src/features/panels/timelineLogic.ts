import type { TimelineItemData } from "../../../../packages/extension-sdk/src/components/catalog";
import { copy } from "../../../../src/shared/copy";
import { formatDuration } from "../conversations/subagentLogic";

// What a surface panel's Timeline says on the phone, apart from drawing it.
// Which item goes where is the window's own reading of the items
// (src/shared/timeline-layout.ts); the phone always draws the list.

const words = copy.ui.timeline;

/** How long an item took, once it has ended. An item that still runs counts for itself. */
export function timelineTook(item: TimelineItemData): string | undefined {
  if (item.startedAt === undefined || item.endedAt === undefined) return undefined;
  return formatDuration(Math.max(0, item.endedAt - item.startedAt));
}

/** Since when an item counts up: it runs, and it has no end yet. */
export function timelineCountsFrom(item: TimelineItemData): number | undefined {
  return item.state === "running" && item.endedAt === undefined ? item.startedAt : undefined;
}

/** An item as a screen reader says it: its title, how it stands, and what its quiet line shows. */
export function timelineSpoken(item: TimelineItemData): string {
  return [
    item.title,
    item.state ? words.state[item.state] : undefined,
    item.description,
    item.added ? words.linesAdded(item.added) : undefined,
    item.removed ? words.linesRemoved(item.removed) : undefined,
    timelineTook(item),
  ]
    .filter(Boolean)
    .join(", ");
}

/** Within this many points of the end, the person is reading the end. */
const END_REACH = 24;

/** How much of the timeline scrolls, and where it stands. */
export type TimelineScroll = { offset: number; height: number; content: number };

/**
 * Whether the person is still at the end after a scroll. Only a move up leaves
 * it: rows that are drawn for the first time put the end out of reach for a
 * moment without the person having gone anywhere.
 */
export function staysAtEnd(was: boolean, before: number, scroll: TimelineScroll): boolean {
  return atEnd(scroll) || (was && scroll.offset >= before);
}

/** Whether a scroll stands at its end, so that what arrives next should come into view. */
export function atEnd(scroll: TimelineScroll): boolean {
  return scroll.height > 0 && scroll.content > 0 && scroll.content - scroll.offset - scroll.height <= END_REACH;
}
