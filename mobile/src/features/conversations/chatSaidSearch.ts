import { useEffect, useRef, useState } from "react";

import type { StudioChatSearchAnswer } from "../../../../packages/studio-protocol/src/public";
import { bestConversationHit, shapeSnippet, snippetSpeaker } from "../../../../src/shared/conversation-snippet";
import type { ApiResult } from "../../api/types";
import { chatWorkspaceKey, matchesChatSearch, type ChatListRow } from "./conversationListLogic";

// What was said in the chats, for the list's search: every connected desktop,
// and every machine a desktop carries this phone to, is asked at once what its
// own chats hold (`conversation.searchChats`), as the desktop's palette asks
// them. A chat found by its words joins the ones found by name, with the line
// that holds them under its title.

/** One machine whose chats are searched, under the id that its rows carry. */
export interface SaidPlace {
  deviceId: string;
  search(query: string): Promise<ApiResult<StudioChatSearchAnswer>>;
}

type Hit = StudioChatSearchAnswer["chats"][number]["hits"][number];

export interface SaidSearch {
  /** What was asked. */
  query: string;
  /** The matching messages of each chat found so far, by `chatWorkspaceKey`. */
  found: ReadonlyMap<string, readonly Hit[]>;
  /** A machine has yet to answer. */
  searching: boolean;
  /** No machine could say: none answered, or none was there to ask. */
  failed: boolean;
}

/** A search waits for this pause in typing, and for a second character, as the desktop's does. */
export const SAID_SEARCH_PAUSE_MS = 250;
const SAID_SEARCH_MIN_CHARS = 2;
/** How much of what comes before the match a line keeps: a phone shows some forty characters of it. */
const SAID_LEAD_CHARS = 14;
/** The longest question a desktop takes. */
const SAID_SEARCH_MAX_CHARS = 200;

const NOTHING_ASKED: SaidSearch = { query: "", found: new Map(), searching: false, failed: false };

/**
 * One search, saying what is known after each answer. `ask` puts it to every
 * place at once, and again to the ones that have joined since: a desktop that
 * connects while the words stand in the box is searched too. A place that
 * cannot answer costs its own chats only. Nothing is said once stopped.
 */
export function searchSaid(query: string, onAnswer: (search: SaidSearch) => void): { ask(places: readonly SaidPlace[]): void; stop(): void } {
  let live = true;
  let waiting = 0;
  let answered = 0;
  let begun = false;
  const asked = new Set<string>();
  const found = new Map<string, readonly Hit[]>();
  const say = () => onAnswer({ query, found: new Map(found), searching: waiting > 0, failed: waiting === 0 && answered === 0 });
  return {
    ask(places) {
      const joined = places.filter((place) => !asked.has(place.deviceId));
      waiting += joined.length;
      // A search just begun leaves what an earlier keystroke found on show.
      if (begun ? joined.length : !joined.length) say();
      begun = true;
      for (const place of joined) {
        asked.add(place.deviceId);
        void place
          .search(query)
          .catch(() => null)
          .then((answer) => {
            if (!live) return;
            waiting -= 1;
            if (answer?.ok) {
              answered += 1;
              for (const chat of answer.data?.chats ?? [])
                found.set(chatWorkspaceKey({ deviceId: place.deviceId, thread: { workspaceId: chat.workspaceId } }), chat.hits);
            }
            say();
          });
      }
    },
    stop() {
      live = false;
    },
  };
}

/** The line under a chat found by what was said in it: who said it, and the words. */
export interface SaidLine {
  speaker: string | null;
  text: string;
}

/**
 * The row's line, or null for a row that its own words already explain or
 * that nothing said in it answers. A workspace with several agents has a row
 * for each, and a message belongs to the one that it was said to. A line left
 * from an earlier keystroke stays only while it holds the words typed since.
 */
export function saidLineOf(row: ChatListRow, search: SaidSearch, query: string): SaidLine | null {
  const hits = search.found.get(chatWorkspaceKey(row));
  if (!hits || !query.trim() || matchesChatSearch(row, query)) return null;
  const own = (row.workspaceChats ?? 1) > 1 ? hits.filter((hit) => hit.agentId === row.thread.agentId) : hits;
  const best = bestConversationHit(own, query);
  const text = best ? shapeSnippet(best.snippet, query, SAID_LEAD_CHARS) : null;
  return best && text !== null ? { speaker: snippetSpeaker(best.from), text } : null;
}

/** What was said in the chats of `places` that answers `query`, kept up as it is typed. */
export function useSaidSearch(places: readonly SaidPlace[], query: string): SaidSearch {
  const [search, setSearch] = useState<SaidSearch>(NOTHING_ASKED);
  // Read when a search starts: a desktop coming back makes a new list, which
  // asks only the ones that were not there before.
  const latest = useRef(places);
  latest.current = places;
  const running = useRef<ReturnType<typeof searchSaid> | null>(null);
  const asked = query.trim().slice(0, SAID_SEARCH_MAX_CHARS);
  const asks = asked.length >= SAID_SEARCH_MIN_CHARS;
  useEffect(() => {
    if (!asks) {
      setSearch(NOTHING_ASKED);
      return;
    }
    // What an earlier keystroke found stays up until this one's first answer.
    setSearch((current) => ({ ...current, searching: true, failed: false }));
    const timer = setTimeout(() => {
      running.current = searchSaid(asked, setSearch);
      running.current.ask(latest.current);
    }, SAID_SEARCH_PAUSE_MS);
    return () => {
      clearTimeout(timer);
      running.current?.stop();
      running.current = null;
    };
  }, [asked, asks]);
  const placeIds = places.map((place) => place.deviceId).join("\n");
  useEffect(() => {
    running.current?.ask(latest.current);
  }, [placeIds]);
  return search;
}
