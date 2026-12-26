// What can be done to a chat as a whole from the phone's "+": its
// "This chat" group (Compact, Hand off, Fork from…, Rewind to…) and the
// "All actions for this chat…" page, as the desktop's "+" menu offers them.
// The rule for which actions a chat has is the timeline package's
// (`packages/conversation-timeline/src/chatActions.ts`), shared with the
// desktop, so both offer the same for the same chat; what is the phone's own
// is what it can carry: no side question and no terminal here. No
// react-native import, so `node --test` can pin it.

import {
  CHAT_MENU_ACTIONS,
  chatActionMatches,
  chatActionMessages,
  chatActionsOffered,
  type ChatActionCapabilities,
  type ChatActionId,
  type ChatActionMessage,
  type ChatCommand,
  type TranscriptEntry,
} from "../../../../packages/conversation-timeline/src/public";
import { clockTime } from "../../components/formatTimestamp";
import { copy } from "../../../../src/shared/copy";

export { CHAT_MENU_ACTIONS, type ChatActionId, type ChatActionMessage, type ChatCommand };

/** What the desktop serves for a chat's actions, from its welcome and this pairing's grant (`chatOffers.ts`). */
type PhoneChatActionOffers = {
  /** This pairing may drive the desktop's chats. */
  operate: boolean;
  /** `conversation.handoff`: the desktop hands a chat off to a fresh session. */
  handoff: boolean;
  /** `conversation.rewind`: the desktop takes a chat back to before one of its messages. */
  rewind: boolean;
  /** `conversation.fork`: the desktop forks a chat beside it. */
  fork: boolean;
};

/**
 * The actions the phone offers for a chat, in the order the sheet lists them.
 * A chat with no reply yet has nothing to act on; a sub-agent's chat is
 * driven by its parent.
 */
export function phoneChatActions(input: {
  cli: string | null | undefined;
  capabilities: ChatActionCapabilities | null | undefined;
  offers: PhoneChatActionOffers;
  hasReply: boolean;
  subagent?: boolean;
}): ChatActionId[] {
  return chatActionsOffered({
    cli: input.cli,
    capabilities: input.capabilities,
    operate: input.offers.operate && input.hasReply,
    subagent: input.subagent,
    carries: {
      handoff: input.offers.handoff,
      rewind: input.offers.rewind,
      fork: input.offers.fork,
      // Neither is the phone's: a side question is the desktop's drawer, and
      // the phone opens no terminal.
      sideQuestion: false,
      terminal: false,
    },
  });
}

/** The actions on the "+"'s first page: the menu's four, as far as the chat has them. */
export function phoneMenuActions(offered: readonly ChatActionId[]): ChatActionId[] {
  return CHAT_MENU_ACTIONS.filter((id) => offered.includes(id));
}

/** The person's messages a fork or a rewind can cut at, newest first. */
export function phoneActionMessages(entries: readonly TranscriptEntry[]): ChatActionMessage[] {
  return chatActionMessages(entries, 30);
}

/** The id the phone names a fork by, as every client names one: its provider's, then a fresh suffix. */
export function forkAgentId(providerId: string, suffix: string): string {
  return `conversation-${providerId}-${suffix}`;
}

/**
 * Whether a message carries pictures or files. The phone gives a message back
 * as its words only, so it neither rewinds nor forks one of these: a rewind
 * would take the pictures out of the chat with nowhere to put them back. The
 * desktop, which reads them back from the chat's store, does both.
 */
export function messageCarriesUploads(message: ChatActionMessage): boolean {
  const { entry } = message;
  return !!(entry.attachments?.length || entry.storedAttachments?.length || entry.files?.length);
}

/**
 * What tapping a message on Fork from… or Rewind to… does: the page's own
 * action, or, for a message with pictures or files, an explanation that the
 * desktop does this one (the phone would give it back without them).
 */
export function messagePressAction(
  message: ChatActionMessage,
  page: "fork" | "rewind",
): "explain" | "fork" | "rewind" {
  return messageCarriesUploads(message) ? "explain" : page;
}

/** A message's words for its row: on one line, its spacing collapsed, the row clamping it to two. */
export function messageRowText(text: string): string {
  const collapsed = text.replace(/\s+/gu, " ").trim();
  return collapsed || "…";
}

const DAY_MS = 24 * 60 * 60 * 1000;

/** Calendar days between two instants in local time; rounded, as a day across a clock change is 23 or 25 hours. */
function calendarDaysBetween(earlier: number, later: number): number {
  const midnight = (at: number) => new Date(at).setHours(0, 0, 0, 0);
  return Math.round((midnight(later) - midnight(earlier)) / DAY_MS);
}

/**
 * When a message was sent, worded as the desktop's Fork from… and Rewind to…
 * word it: the clock alone today, "Yesterday" and then the weekday within the
 * week, and the date past that, with the year once it is not this one.
 * A reply's footer and the news about an agent say theirs the same way.
 */
export function messageTimeLabel(createdAt: number | undefined, now: number): string {
  if (createdAt === undefined || !Number.isFinite(createdAt)) return "";
  const clock = clockTime(createdAt);
  const days = calendarDaysBetween(createdAt, now);
  if (days === 0) return clock;
  if (days === 1) return `${copy.phone.conversations.chatActions.yesterday} ${clock}`;
  if (days > 1 && days < 7) return `${new Date(createdAt).toLocaleDateString([], { weekday: "short" })} ${clock}`;
  const sameYear = new Date(createdAt).getFullYear() === new Date(now).getFullYear();
  const day = new Date(createdAt).toLocaleDateString(
    [],
    sameYear ? { month: "short", day: "numeric" } : { month: "short", day: "numeric", year: "numeric" },
  );
  return `${day}, ${clock}`;
}

/**
 * What the Actions page lists for a search: the actions whose name holds it,
 * then the agent's commands whose name or description does. `names` are the
 * actions' words, from the copy file.
 */
export function actionsPageRows<Command extends ChatCommand>(
  offered: readonly ChatActionId[],
  commands: readonly Command[],
  query: string,
  names: Record<ChatActionId, string>,
): { actions: ChatActionId[]; commands: Command[] } {
  return {
    actions: offered.filter((id) => chatActionMatches(query, names[id])),
    commands: commands.filter((command) => chatActionMatches(query, command.name, command.description)),
  };
}
