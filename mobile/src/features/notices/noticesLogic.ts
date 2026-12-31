// Notices are DERIVED, not stored. Everything on the bell is a view over what the phone already holds —
// the merged chat list — so there is no notification store to keep in sync,
// expire or migrate, and nothing to go stale behind a screen that is not open.
//
// No react-native import, so `node --test` can pin every rule here.

import {
  type ConversationListedThread as ConversationThread,
} from "../../../../packages/conversation-protocol/src/public";
import {
  CHAT_EARLIER_AFTER_MS,
  chatOpenedKey,
  chatRowState,
  chatRowTitle,
  chatTurnEndedAt,
  type ChatListRow,
} from "../conversations/conversationListLogic";
import type { SubagentChatParent } from "../conversations/subagentLogic";
import { projectKey, projectNeedsYou, type PhoneProject } from "../projects/phoneProjects";
import type { Resident } from "../../../../packages/studio-protocol/src/public";
import { copy } from "../../../../src/shared/copy";

/**
 * Which half of the bell a notice belongs to.
 *
 * `needs-you` is anything stopped waiting for a person. `can-wait` is anything
 * that happened and is worth knowing about. The split is the screen's one
 * control, and it is a split by *who has to act*, not by severity.
 */
export type NoticeLane = "needs-you" | "can-wait";

export interface Notice {
  /**
   * Stable across reads, because the read set is stored against it: a notice
   * whose id changed every refresh would be unread forever.
   */
  id: string;
  lane: NoticeLane;
  title: string;
  /** The one muted line under the title. */
  message: string | null;
  /** The project the notice belongs to, as the row's chip. */
  context: string | null;
  /** The machine it is on, where the notices come from more than one. */
  machine: string | null;
  /** When it happened, for the row's age. */
  at: number;
  /** Where opening it lands: the chat itself, the chat of one of the person's long-lived agents, or a project's chat. */
  target:
    | { deviceId: string; thread: ConversationThread; parent?: SubagentChatParent }
    | { deviceId: string; residentId: string }
    | { deviceId: string; projectId: string };
}

export interface NoticeBuildInput {
  chats: readonly ChatListRow[];
  /** When this phone last opened each chat, by `chatOpenedKey`; a turn seen is not a turn to report. */
  openedAt: Record<string, number>;
  now: number;
  /** Every paired machine's name by its id; with more than one, a notice says which it is from. */
  machines?: ReadonlyMap<string, string>;
  /** The person's long-lived agents, which are in no chat list. */
  residents?: readonly { deviceId: string; resident: Pick<Resident, "id" | "name" | "state" | "needs" | "lastAt"> }[];
  /** The person's projects, whose threads are in no chat list while they run on the project's own machine. */
  projects?: readonly PhoneProject[];
}

/**
 * Every notice the phone can derive, newest first inside each lane.
 *
 * The row state is the chat list's own (`chatRowState`), so the bell and the
 * list can never disagree: a chat waiting on an approval or an answer is a
 * needs-you notice, and one that finished a turn nobody has seen since —
 * on this phone or, where the desktop lists its visits, anywhere — within the
 * last day is a can-wait one. A chat has one state at a time, so it never
 * produces both.
 *
 * The day holds here even for a chat the person marked unread, which the list
 * tints at any age: the bell says what happened lately, and a mark is a note
 * the person left on the list for themselves, not news. Ringing it would put a
 * turn that ended last week at the top of what just happened.
 */
export function buildNotices(input: NoticeBuildInput): Notice[] {
  const notices: Notice[] = [];
  // A chat in a container or on one of a desktop's machines is on no paired
  // machine itself: its row says where it runs.
  const machineOf = (deviceId: string, host?: ConversationThread["host"]) =>
    (input.machines?.size ?? 0) > 1 ? (input.machines?.get(deviceId) ?? host?.label ?? null) : null;

  const waiting: ChatListRow[] = [];
  for (const row of input.chats) {
    const { thread } = row;
    const openedAt = input.openedAt[chatOpenedKey(row.deviceId, thread.agentId)] ?? null;
    const state = chatRowState(thread, { now: input.now, openedAt });
    const { title } = chatRowTitle(row);
    const context = row.projectName || null;
    const target = { deviceId: row.deviceId, thread, ...(row.threadOf ? { parent: row.threadOf } : {}) };
    const key = `${row.deviceId}:${thread.agentId}`;
    if (state === "needs-input") {
      waiting.push(row);
      notices.push({
        id: `chat-waiting:${key}`,
        lane: "needs-you",
        title: thread.phase === "waiting_for_approval" ? copy.phone.notices.noticesLogic.needsApproval(title) : copy.phone.notices.noticesLogic.askedAQuestion(title),
        message: null,
        context,
        machine: machineOf(row.deviceId, thread.host),
        at: thread.updatedAt,
        target,
      });
      continue;
    }
    // A finished chat always has a turn end; the fallback only satisfies the type.
    const ended = chatTurnEndedAt(thread) ?? thread.updatedAt;
    // How a project's thread ended is its project's to say, as for a thread beside the project.
    if (state === "finished" && !row.threadOf && input.now - ended < CHAT_EARLIER_AFTER_MS) {
      notices.push({
        // The turn's end is part of the id: a second turn finishing on the
        // same chat is a second notice, and marking the first read must not
        // silence it. The end and not `updatedAt`, which a rename or a usage
        // report moves too, and which would mint a fresh unread notice for
        // the same turn.
        id: `chat-finished:${key}:${ended}`,
        lane: "can-wait",
        title: copy.phone.notices.noticesLogic.finished(title),
        message: null,
        context,
        machine: machineOf(row.deviceId, thread.host),
        at: ended,
        target,
      });
    }
  }

  // An agent that needs the person is stopped as a chat that waits is. What it
  // finished is said by its own row, so it is no notice.
  for (const { deviceId, resident } of input.residents ?? []) {
    if (resident.state !== "needs-you") continue;
    notices.push({
      id: `resident-waiting:${deviceId}:${resident.id}`,
      lane: "needs-you",
      title: copy.phone.residents.notice.needsYou(resident.name),
      message: resident.needs,
      context: null,
      machine: machineOf(deviceId),
      at: resident.lastAt ?? input.now,
      target: { deviceId, residentId: resident.id },
    });
  }

  // A project says that something of it waits, whichever of its threads that is.
  // Where the chat that waits is in the list, its own notice has said so already.
  for (const project of input.projects ?? []) {
    if (!projectNeedsYou(project)) continue;
    const { deviceId, chatId } = project;
    const isLead = (row: ChatListRow) =>
      row.deviceId === deviceId && row.thread.workspaceId === chatId && row.thread.agentId === project.agentId;
    const isThread = ({ threadOf }: ChatListRow) => threadOf?.at?.deviceId === deviceId && threadOf.at.workspaceId === chatId;
    if (waiting.some((row) => isLead(row) || isThread(row))) continue;
    notices.push({
      id: `project-waiting:${projectKey(project)}`,
      lane: "needs-you",
      title:
        project.work.state === "approval"
          ? copy.phone.notices.noticesLogic.needsApproval(project.name)
          : copy.phone.notices.noticesLogic.askedAQuestion(project.name),
      message: null,
      context: null,
      machine: (input.machines?.size ?? 0) > 1 ? project.machineName : null,
      at: input.chats.find(isLead)?.thread.updatedAt ?? project.updatedAt,
      target: { deviceId, projectId: project.id },
    });
  }

  return notices.sort((a, b) => b.at - a.at);
}

export interface NoticeLanes {
  needsYou: Notice[];
  canWait: Notice[];
  /** Can-wait notices this phone has not marked read; drives the bell's dot. */
  unreadCanWait: Notice[];
}

/**
 * The two lanes, and which can-wait rows are unread.
 *
 * Read state is the ONE thing persisted, and only for the
 * can-wait lane: a needs-you notice is resolved by the thing itself no longer
 * waiting, which the phone can see, so storing "I read it" there would let a
 * row be dismissed while the agent is still stopped.
 */
export function splitNotices(notices: readonly Notice[], readIds: readonly string[]): NoticeLanes {
  const read = new Set(readIds);
  const needsYou = notices.filter((notice) => notice.lane === "needs-you");
  const canWait = notices.filter((notice) => notice.lane === "can-wait");
  return { needsYou, canWait, unreadCanWait: canWait.filter((notice) => !read.has(notice.id)) };
}

/**
 * The bell's dot: anything waiting, or anything unread that can wait.
 *
 * The dot is not the count. The count is on the screen's two segments, because
 * a number on a bell is a number nobody can act on.
 */
export function bellCount(lanes: NoticeLanes): number {
  return lanes.needsYou.length + lanes.unreadCanWait.length;
}

/**
 * The read set, without the notices that a day has taken off the bell, so it
 * cannot grow forever. The age is in the id itself. What is listed now says
 * nothing about it: a desktop that is asleep lists no chats, and its notices
 * come back with it.
 */
export function pruneReadIds(readIds: readonly string[], now: number): string[] {
  return readIds.filter((id) => now - Number(id.slice(id.lastIndexOf(":") + 1)) < CHAT_EARLIER_AFTER_MS);
}
