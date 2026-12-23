// Where something in a chat is on the phone, by the id that the activity
// service gives it: a step or a call (a tool call's id), a message, a turn, or
// a sub-agent (the call that started it). An extension that lists what an
// agent did names a place this way (`openChat`'s `item`). It answers what the
// desktop's `chatItems.ts` answers, over the phone's own rows. No react-native
// import, so `node --test` can pin it.

import { isEarlierLaneTurn, type AgentLane, type ConversationRow } from "../../../../packages/conversation-timeline/src/public";

export type ChatPlace =
  /** A row of the chat, and what in it is lit: the step itself, or the whole row. */
  | { at: "row"; index: number; lit: string }
  /** On a sub-agent's own page: one of its steps, or the page itself. */
  | { at: "agent"; laneId: string; item?: string };

/** The id that lights a whole row, apart from the steps' own ids. */
export const rowLight = (rowId: string) => `row:${rowId}`;

const turnOf = (row: ConversationRow): string | undefined =>
  row.kind === "agent" ? row.lane.turn : "turn" in row ? row.turn : undefined;

/**
 * Finds `item`, or null when what is loaded does not hold it. `wholeHistory`
 * says that no earlier page is left: until then, an agent that started on an
 * earlier page stands in a row made up for it, and its real one is to come.
 */
export function locateChatPlace(
  chat: { rows: readonly ConversationRow[]; lanes: readonly AgentLane[] },
  item: string,
  wholeHistory: boolean,
): ChatPlace | null {
  const { rows, lanes } = chat;
  const step = rows.findIndex((row) => row.kind === "tools" && row.tools.some((tool) => tool.id === item));
  if (step >= 0) return { at: "row", index: step, lit: item };
  const card = rows.findIndex((row) => row.kind === "agent" && row.lane.id === item);
  if (card >= 0) {
    if (!wholeHistory && isEarlierLaneTurn(turnOf(rows[card]) ?? "")) return null;
    return { at: "row", index: card, lit: rowLight(rows[card].id) };
  }
  // An agent's steps, and the agents that it started itself, are read on its page.
  const within = lanes.find((lane) => lane.steps.some((each) => each.id === item));
  if (within) return { at: "agent", laneId: within.id, item };
  // An agent that has no card in the chat, as a workflow's has not, still has its page.
  if (lanes.some((lane) => lane.id === item)) return { at: "agent", laneId: item };
  const said = rows.findIndex(
    (row) => row.id === item && ((row.kind === "message" && row.role === "user") || row.kind === "studio"),
  );
  let index = said >= 0 ? said : rows.findIndex((row) => row.kind !== "studio" && turnOf(row) === item);
  // A turn that ended before it said or did anything has only the row that says so, which names no turn.
  if (index < 0) index = rows.findIndex((row) => row.id === `failed:${item}`);
  return index < 0 ? null : { at: "row", index, lit: rowLight(rows[index].id) };
}

export type PlaceStep =
  | { do: "go"; place: ChatPlace }
  /** Nothing yet: the chat is still opening, or a page is on its way. */
  | { do: "wait" }
  /** Read the page before this one. */
  | { do: "load" }
  /** An earlier page did not load, which the chat says itself. */
  | { do: "stop" }
  | { do: "missing" };

/** What a chat that was asked for `item` does next, as its rows arrive. */
export function nextPlaceStep(
  chat: {
    rows: readonly ConversationRow[];
    lanes: readonly AgentLane[];
    page: { hasMore: boolean; beforeCursor: number | null };
    /** The chat holds all that its desktop has sent so far. */
    live: boolean;
  },
  item: string,
  asked: { loading: boolean; /** The cursor that the last page was read from; undefined before the first. */ from?: number | null },
): PlaceStep {
  const more = chat.page.hasMore && chat.page.beforeCursor !== null;
  const place = locateChatPlace(chat, item, chat.live && !more);
  if (place) return { do: "go", place };
  if (!chat.live || asked.loading) return { do: "wait" };
  if (!more) return { do: "missing" };
  return asked.from === chat.page.beforeCursor ? { do: "stop" } : { do: "load" };
}
