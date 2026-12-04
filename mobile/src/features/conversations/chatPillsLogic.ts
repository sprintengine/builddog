// The pills above a chat's composer on the phone: which show and what each
// counts, from what the desktop already sends (the chat's events, its listed
// pull requests and servers, its sub-agents and scheduled messages). The rules
// are the timeline package's, shared with the desktop's row
// (`packages/conversation-timeline/src/chatPills.ts`), so both screens agree
// on which pill shows. No react-native import, so `node --test` can pin it.

import {
  CHAT_STATUS_PILLS,
  deriveTaskList,
  liveAgentsForPill,
  pullRequestsForPill,
  runningPillOf,
  tasksPillShows,
  type AgentLane,
  type ChatStatusPillId,
  type RunningPill,
  type TodoProgress,
  type TranscriptEntry,
} from "../../../../packages/conversation-timeline/src/public";
import type {
  ConversationBackgroundTask,
  ConversationGoal,
  ConversationSubagent,
  ConversationWireLocalServer,
} from "../../../../packages/conversation-protocol/src/public";

/** A pull request as the listed chat carries it: the fields the pill reads. */
export type PhonePillPullRequest = {
  url: string;
  number: number;
  title?: string;
  state: "open" | "merged" | "closed";
  openedAt?: number;
};

/** A live sub-agent: a lane in the agent's turn, or a chat the desktop started for this one. */
export type PhonePillAgent = {
  key: string;
  live: boolean;
  name: string;
  providerId: string | null;
  lane?: AgentLane;
  subagent?: ConversationSubagent;
};

export type PhonePillFacts = {
  agents: PhonePillAgent[];
  tasks: TodoProgress | null;
  goal: ConversationGoal | null;
  running: RunningPill<ConversationWireLocalServer> | null;
  pullRequests: PhonePillPullRequest[];
  scheduledCount: number;
  shown: Record<ChatStatusPillId, boolean>;
  /** The pills that show, in row order. */
  order: ChatStatusPillId[];
};

const ENDED = new Set(["completed", "failed", "stopped"]);

/** What the row says, read off the chat. */
export function phonePillFacts(input: {
  entries: readonly TranscriptEntry[];
  activeTurn: boolean;
  goal: ConversationGoal | null;
  backgroundTasks: readonly ConversationBackgroundTask[];
  lanes: readonly AgentLane[];
  subagents: readonly ConversationSubagent[];
  /** The chat's own runtime, which its lanes run on. */
  providerId: string | null;
  pullRequests: readonly PhonePillPullRequest[] | undefined;
  localServers: readonly ConversationWireLocalServer[] | undefined;
  scheduledCount: number;
}): PhonePillFacts {
  const agents = liveAgentsForPill<PhonePillAgent>([
    ...input.subagents.map((subagent) => ({
      key: `chat:${subagent.agentId}`,
      live: !ENDED.has(subagent.status),
      name: subagent.title,
      providerId: subagent.providerId ?? null,
      subagent,
    })),
    ...input.lanes
      .filter((lane) => !lane.parentId)
      .map((lane) => ({
        key: `lane:${lane.id}`,
        live: lane.status === "running",
        name: lane.subagentType || lane.task,
        providerId: input.providerId,
        lane,
      })),
  ]);
  const tasks = deriveTaskList(input.entries, input.activeTurn);
  const running = runningPillOf(input.localServers, input.backgroundTasks);
  const pullRequests = pullRequestsForPill(input.pullRequests);
  const shown: Record<ChatStatusPillId, boolean> = {
    agents: agents.length > 0,
    tasks: tasksPillShows(tasks, input.goal),
    pr: pullRequests.length > 0,
    running: running !== null,
    scheduled: input.scheduledCount > 0,
  };
  return {
    agents,
    tasks,
    goal: input.goal,
    running,
    pullRequests,
    scheduledCount: input.scheduledCount,
    shown,
    order: CHAT_STATUS_PILLS.filter((id) => shown[id]),
  };
}

/**
 * The row as a whole: whether it draws at all, which it does while a status
 * pill has something to say or the chat has something it can use (a
 * knowledge base, skills); and what the small pill that brings a hidden row
 * back counts. That count is the status pills only, as on the desktop: a
 * knowledge base or skills are what the chat can use, not what it has going
 * on.
 */
export function phonePillRow(
  facts: Pick<PhonePillFacts, "order">,
  input: { knowledge: string | null | undefined; skills: boolean; mcp?: boolean },
): { draws: boolean; hiddenCount: number | null } {
  return {
    draws: facts.order.length > 0 || Boolean(input.knowledge) || input.skills || input.mcp === true,
    hiddenCount: facts.order.length > 0 ? facts.order.length : null,
  };
}
