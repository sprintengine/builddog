import type { ConversationSubagent, ConversationListedThread as ConversationThread } from "../../../../packages/conversation-protocol/src/public";
import type { MobileSession } from "../../api/types";
import { deviceIdOfEnvironment, type PhonePlaces } from "./chatArtifacts";
import { chatSessionOf } from "./containerChats";
import { subagentEnded, subagentSignedOut, subagentThread, type SubagentChatParent } from "./subagentLogic";

// Where a chat's sub-agents run. All but one kind run beside the chat that
// started them. A project's thread can run on another of the person's
// machines, where it is an ordinary chat: the phone then opens it, answers it
// and reads what it made on that machine, over the same way that it reaches
// the machine's other chats.
//
// No React Native here, so the regression suite reads the same rules.

/** The id that the phone reaches a sub-agent's chat by, or null when it does not reach that machine or there is no chat yet. */
export function subagentDeviceId(
  { elsewhere }: Pick<ConversationSubagent, "elsewhere">,
  /** The machine of the chat that started it. */
  home: string,
  phone: PhonePlaces,
): string | null {
  if (!elsewhere) return home;
  return elsewhere.chatId ? deviceIdOfEnvironment(elsewhere.environmentId, phone) : null;
}

/** The session that a sub-agent on another machine is reached by, where the phone reaches it. */
export function sessionElsewhere(subagent: Pick<ConversationSubagent, "elsewhere">, phone: PhonePlaces): MobileSession | null {
  if (!subagent.elsewhere) return null;
  const deviceId = subagentDeviceId(subagent, "", phone);
  const session = deviceId ? chatSessionOf(phone.sessions, deviceId) : undefined;
  return session && session.status !== "revoked" ? session : null;
}

/**
 * Whether looking at a thread's project may connect to the thread. A chat
 * container that has nothing to do rests, and a list that is only looked at
 * must not start it.
 */
export const mayFollowElsewhere = (session: Pick<MobileSession, "container">, thread: Pick<ConversationSubagent, "status">): boolean =>
  !session.container || !subagentEnded(thread.status);

/** A sub-agent's chat, opened over the chat that started it. */
export type OpenedSubagent = { deviceId: string; thread: ConversationThread; parent: SubagentChatParent };

/** What a press on a sub-agent opens: its chat, or, by its id, the words on where it can be opened. */
export type SubagentTarget = OpenedSubagent | { away: string };

export function openedSubagent(
  subagent: ConversationSubagent,
  from: {
    deviceId: string;
    thread: ConversationThread;
    name: string;
    /** The chat at the top, not a sub-agent itself. */
    main: boolean;
  },
  phone: PhonePlaces,
): SubagentTarget {
  const deviceId = subagentDeviceId(subagent, from.deviceId, phone);
  if (!deviceId) return { away: subagent.agentId };
  return {
    deviceId,
    thread: subagentThread(subagent, from.thread),
    parent: {
      agentId: from.thread.agentId,
      name: from.name,
      main: from.main,
      ...(subagent.elsewhere ? { at: { deviceId: from.deviceId, workspaceId: from.thread.workspaceId } } : {}),
      ...(subagentSignedOut(subagent) ? { signedOut: true } : {}),
    },
  };
}
