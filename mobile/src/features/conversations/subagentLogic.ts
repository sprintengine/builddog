// A chat's subagents as the phone lists them: the chats it started with
// `subagent.start` (named by the desktop, `conversation-subagents`) beside the
// agents its CLI spawned (the lanes `conversation-timeline`'s rows read off its
// transcript). Each opens as a chat of its own, with a link back to its parent
// and only its own children listed under it, as the desktop's panel lists them
// (`subagentFamily.tsx`). No react-native import, so `node --test` can pin it.

import {
  type ConversationSubagent,
  type ConversationSubagentStatus,
  type ConversationListedThread as ConversationThread,
} from "../../../../packages/conversation-protocol/src/public";
import {
  foldWork,
  formatStepDuration,
  isSubagentStart,
  knowledgePlace,
  workingRunId,
  type AgentLane,
  type ConversationRow,
  type RowTool,
  type WorkBlock,
  type WorkItem,
  type WorkWords,
} from "../../../../packages/conversation-timeline/src/public";
import { customAgentNameFromId, isCustomAgentCli } from "../../../../packages/studio-protocol/src/custom-agents";
import { clockTime } from "../../components/formatTimestamp";
import { knowledgeReadMissed } from "./knowledgeStepLogic";
import { formatTokenCount } from "./promptCache";
import { copy } from "../../../../src/shared/copy";
import { isRecord } from "../../../../src/shared/records";
import { placeSubagentSignIns, type SubagentMention } from "../../../../src/shared/subagent-sign-in-place";

export type SubagentTone = "working" | "waiting" | "failed" | "quiet";

const ENDED: ReadonlySet<ConversationSubagentStatus> = new Set(["completed", "failed", "stopped"]);

/** Whether a subagent chat's task has ended, as the desktop reads its status. */
export function subagentEnded(status: ConversationSubagentStatus): boolean {
  return ENDED.has(status);
}

/**
 * How a subagent chat stands, in the desktop's words (`SubagentStatusWords`):
 * "Waiting on you" in the warn tone, "Working · 42s" in the accent while it
 * runs, then "Done in 1m 4s", "Failed after 9s" (error ink) or "Stopped after
 * 3m". One its parent resumed leads with its round ("Round 2 · Done in 40s")
 * and is timed from that round. One that a usage limit stopped, and that the
 * desktop resumes at the reset, says until when it waits, in the warn tone, and
 * one whose CLI is not signed in says that.
 */
export function chatSubagentStatus(
  subagent: Pick<
    ConversationSubagent,
    "status" | "startedAt" | "endedAt" | "round" | "roundStartedAt" | "resumeAt" | "failure"
  >,
  now: number,
): { text: string; tone: SubagentTone } {
  const { status, endedAt } = subagent;
  const resumed = subagent.round !== undefined && subagent.roundStartedAt !== undefined;
  const startedAt = resumed ? subagent.roundStartedAt! : subagent.startedAt;
  const lead = resumed ? `${copy.panels.agentChat.chatSubagents.round(subagent.round!)} · ` : "";
  const words = (text: string, tone: SubagentTone) => ({ text: `${lead}${text}`, tone });
  const statusWords = copy.phone.conversations.subagentLogic;
  if (status === "needs_input") return words(statusWords.waitingOnYou, "waiting");
  if (status === "queued") return words(copy.panels.agentChat.chatSubagents.waitsForItsTurn, "quiet");
  if (!subagentEnded(status)) {
    // A task that ended and works again on a follow-up has no clock of its
    // task's to count.
    return endedAt === undefined
      ? words(statusWords.workingFor(formatElapsed(now - startedAt)), "working")
      : words(statusWords.working, "working");
  }
  const took = endedAt === undefined ? undefined : formatDuration(Math.max(0, endedAt - startedAt));
  // A usage limit stopped it, and the desktop resumes it when the limit resets.
  if (subagent.resumeAt !== undefined && status !== "completed")
    return words(copy.panels.agentChat.chatSubagents.waitsForLimit(resumeClock(subagent.resumeAt, now)), "waiting");
  if (status === "failed" && subagentSignedOut(subagent))
    return words(copy.panels.agentChat.chatSubagents.notSignedIn, "waiting");
  if (status === "failed") return words(took ? statusWords.failedAfter(took) : statusWords.failed, "failed");
  if (status === "stopped") return words(took ? statusWords.stoppedAfter(took) : statusWords.stopped, "quiet");
  return words(took ? statusWords.doneIn(took) : statusWords.done, "quiet");
}

/** Whether a subagent's task waits for its CLI to be signed in; the desktop carries on with it once it is. */
export function subagentSignedOut(subagent: Pick<ConversationSubagent, "failure">): boolean {
  return subagent.failure?.kind === "auth_expired";
}

/**
 * Where the chat shows each sign-in that its subagents wait for, as the
 * desktop places it (`placeSubagentSignIns`): by the id of the step that
 * started one, or by the news of its failure.
 */
export function subagentSignInPlaces(
  rows: readonly ConversationRow[],
  subagents: readonly ConversationSubagent[],
): ReadonlyMap<string, ConversationSubagent> {
  const waiting = new Map(subagents.filter(subagentSignedOut).map((subagent) => [subagent.agentId, subagent]));
  if (waiting.size === 0) return NO_PLACES;
  return placeSubagentSignIns(
    rows.flatMap((row): SubagentMention[] => {
      if (row.kind === "tools")
        return row.tools
          .filter((tool) => isSubagentStart(tool) && tool.status !== "error")
          .map((tool) => ({ step: tool.id, subagentId: subagentStartFacts(tool, null).subagentId }));
      return row.kind === "studio" && row.notices?.length ? [{ row: row.id, notices: row.notices }] : [];
    }),
    waiting,
  );
}

const NO_PLACES: ReadonlyMap<string, ConversationSubagent> = new Map();

/** When a resume goes out: the time today, else the day and the time. */
function resumeClock(at: number, now: number): string {
  const date = new Date(at);
  const time = clockTime(at);
  if (date.toDateString() === new Date(now).toDateString()) return time;
  return `${date.toLocaleDateString([], { weekday: "short" })} ${time}`;
}

/** What a subagent chat is called on its row and its screen. */
export function chatSubagentName(subagent: Pick<ConversationSubagent, "title" | "task">): string {
  return subagent.title.trim() || subagent.task.trim() || copy.phone.conversations.subagentLogic.subagent;
}

const PHASES: Record<ConversationSubagentStatus, ConversationThread["phase"]> = {
  queued: "idle",
  starting: "starting",
  working: "running",
  needs_input: "waiting_for_input",
  completed: "completed",
  failed: "failed",
  stopped: "idle",
};

/**
 * The thread a subagent chat opens as. It is a chat like any other on the
 * wire, followed by its own ids; the list leaves it out, so what the chat
 * screen needs of a listed thread is taken from its row, and where it runs
 * from its parent, which runs it on the same machine. A project's thread on
 * another machine is that machine's own chat, under the id it has there
 * (`openedSubagent` says how the phone reaches it).
 */
export function subagentThread(subagent: ConversationSubagent, parent: ConversationThread): ConversationThread {
  return {
    workspaceId: subagent.elsewhere?.chatId ?? subagent.workspaceId,
    agentId: subagent.agentId,
    title: chatSubagentName(subagent),
    phase: PHASES[subagent.status],
    createdAt: subagent.startedAt,
    updatedAt: subagent.endedAt ?? subagent.startedAt,
    providerId: subagent.providerId,
    modelId: subagent.modelId,
    turnCount: 0,
    lastSeq: 0,
    ...(subagent.sessionId ? { sessionId: subagent.sessionId } : {}),
    ...(subagent.permissionPreset ? { permissionPreset: subagent.permissionPreset } : {}),
    ...(subagent.capabilities ? { capabilities: subagent.capabilities } : {}),
    ...(parent.host && !subagent.elsewhere ? { host: parent.host } : {}),
  };
}

/**
 * The chat a subagent chat was started from, which its screen links back to.
 * `main` when that chat is the one at the top, not a subagent itself.
 */
export type SubagentChatParent = {
  agentId: string;
  name: string;
  main: boolean;
  /**
   * Where that chat is, when that is not where this one runs: a project's
   * thread on another machine. Absent, it is beside this one.
   */
  at?: { deviceId: string; workspaceId: string };
  /** Set where the subagent's CLI was not signed in when it was opened: a chat that never started has no turn to say so. */
  signedOut?: boolean;
};

/** Who a subagent's screen leads back to: the chat or agent it was started from. */
export type SubagentParent =
  | { kind: "chat"; agentId: string; name: string; main: boolean }
  | { kind: "lane"; laneId: string; name: string };

/** "Main chat" for the chat at the top, "Parent agent" for one between, as the desktop's card says. */
export function parentRelation(parent: SubagentParent): string {
  return parent.kind === "chat" && parent.main ? copy.phone.conversations.subagentLogic.mainChat : copy.phone.conversations.subagentLogic.parentAgent;
}

/**
 * The agents a CLI spawned that belong directly to the chat (`parentLaneId`
 * absent) or to one of them: never a grandchild, which is read by going into
 * its own parent.
 */
export function directLanes(lanes: readonly AgentLane[], parentLaneId?: string): AgentLane[] {
  return lanes.filter((lane) => (parentLaneId === undefined ? !lane.parentId : lane.parentId === parentLaneId));
}

/** One row of a Subagents list. */
export type SubagentEntry =
  | { kind: "chat"; key: string; startedAt: number; working: boolean; subagent: ConversationSubagent }
  | { kind: "lane"; key: string; startedAt: number; working: boolean; lane: AgentLane };

/**
 * The Subagents list: the ones still working (or waiting on you) first, oldest
 * first, then the finished ones newest first, the two kinds side by side by
 * when each started. A lane's key is its spawning call's id, a chat's its
 * agent id, so the two never meet.
 */
export function subagentEntries(input: {
  lanes: readonly AgentLane[];
  subagents: readonly ConversationSubagent[];
}): { working: SubagentEntry[]; finished: SubagentEntry[] } {
  const entries: SubagentEntry[] = [
    ...input.subagents.map(
      (subagent): SubagentEntry => ({
        kind: "chat",
        key: `chat:${subagent.agentId}`,
        startedAt: subagent.startedAt,
        working: !subagentEnded(subagent.status),
        subagent,
      }),
    ),
    ...input.lanes.map(
      (lane): SubagentEntry => ({
        kind: "lane",
        key: `lane:${lane.id}`,
        startedAt: lane.startedAt,
        working: lane.status === "running",
        lane,
      }),
    ),
  ];
  const byStart = (a: SubagentEntry, b: SubagentEntry) => a.startedAt - b.startedAt;
  return {
    working: entries.filter((entry) => entry.working).sort(byStart),
    finished: entries
      .filter((entry) => !entry.working)
      .sort(byStart)
      .reverse(),
  };
}

/** "2 working · 3 finished", what the foot of the list says. */
export function subagentsFooter(working: number, finished: number): string {
  return [working ? `${working} working` : null, finished ? `${finished} finished` : null].filter(Boolean).join(" · ");
}

/** How many subagents a chat has and how many are working, for its page's row. */
export function subagentCounts(lanes: readonly AgentLane[], subagents: readonly ConversationSubagent[]): {
  total: number;
  working: number;
} {
  const top = directLanes(lanes);
  return {
    total: top.length + subagents.length,
    working:
      top.filter((lane) => laneGlyphState(lane) === "working").length +
      subagents.filter((subagent) => !subagentEnded(subagent.status)).length,
  };
}

/**
 * How many screens to go back to reach the route `matches` picks, the nearest
 * one under the top first; null when no screen under the top is it. A parent's
 * link pops back to the parent's own screen, so its socket, draft and place
 * are as they were left, rather than opening it a second time.
 */
export function stepsBackTo<Route>(routes: readonly Route[], matches: (route: Route) => boolean): number | null {
  for (let index = routes.length - 2; index >= 0; index--) if (matches(routes[index])) return routes.length - 1 - index;
  return null;
}

// not-copy: this table holds the product names of the agent harnesses, which are names rather than words.
const HARNESS_NAMES: Readonly<Record<string, string>> = {
  "claude-code": "Claude Code",
  codex: "Codex",
  cursor: "Cursor",
  grok: "Grok",
  opencode: "OpenCode",
  "kimi-code": "Kimi Code",
  "kimi-claude": "Kimi Code",
  muse: "Muse",
  zai: "Z.AI",
  antigravity: "Antigravity",
};

/** A harness as a person reads its name, as the desktop names it (`subagentIcon.tsx`). */
export function harnessName(cli: string): string {
  return HARNESS_NAMES[cli] ?? (isCustomAgentCli(cli) ? customAgentNameFromId(cli) : cli);
}

/**
 * What a `subagent.start` step says of what it started: the chat's id where
 * its answer came back (a long answer reaches the transcript cut, so the id is
 * looked for in the text as well), the harness it runs on (the chat's own
 * where the call named none), and the row's words, "Started a subagent ·
 * Cursor · muse-wonder-1.0 · Read-only", as the desktop's row says them.
 */
export function subagentStartFacts(
  tool: { input?: unknown; output?: unknown },
  chatCli: string | null,
  /** In the chat of a project's own agent it is a thread, by its name. */
  ofProject = false,
): { subagentId: string | null; cli: string | null; words: string } {
  const input = isRecord(tool.input) ? tool.input : {};
  const output = typeof tool.output === "string" ? tool.output : "";
  let subagentId: string | null = null;
  try {
    const parsed = JSON.parse(output) as { subagentId?: unknown };
    subagentId = typeof parsed.subagentId === "string" ? parsed.subagentId : null;
  } catch {
    subagentId = /"subagentId":\s*"([^"]+)"/u.exec(output)?.[1] ?? null;
  }
  const named = typeof input.cli === "string" && input.cli ? input.cli : null;
  const model = typeof input.cliModel === "string" ? input.cliModel.replace(/\[.*$/u, "") : null;
  const name = typeof input.name === "string" ? input.name.trim() : "";
  const words = ofProject
    ? name ? copy.projects.thread.started(name) : copy.projects.thread.startedOne
    : [copy.phone.conversations.subagentLogic.startedASubagent, named ? harnessName(named) : null, model, input.readOnly === true ? copy.phone.conversations.subagentLogic.readOnly : null]
    .filter(Boolean)
    .join(" · ");
  return { subagentId, cli: named ?? chatCli, words };
}

// ── The agents its CLI spawned ──────────────────────────────────────────────
// How a lane reads on the phone: its status in words, its line in a list, the
// Agents screen's totals. Ported from the studio's chat (subagentStatus.tsx,
// subagentResult.tsx and the Agents tab) so a lane says the same words on both
// surfaces.

/** "Explore agent", or "Agent" when the call named no type. */
export function laneLabel(lane: Pick<AgentLane, 'subagentType'>): string {
  const type = lane.subagentType?.trim()
  return type ? copy.phone.conversations.subagentLogic.typedAgent(type) : copy.phone.conversations.subagentLogic.agent
}

export type AgentGlyphState = 'working' | 'done' | 'failed' | 'stopped' | 'unknown'
export function laneGlyphState(lane: AgentLane): AgentGlyphState {
  if (lane.status === 'running') return 'working'
  if (lane.agent?.state === 'failed' || lane.outcome === 'error') return 'failed'
  if (lane.agent?.state === 'stopped' || lane.outcome === 'stopped' || lane.outcome === 'declined') return 'stopped'
  if (lane.agent?.state === 'unknown') return 'unknown'
  return 'done'
}

/** How long a step or an agent took, on the transcript's one clock ("7h 0m 50s"). A whole minute drops its "0s". */
export function formatDuration(ms: number): string {
  return formatStepDuration(ms).replace(/ 0s$/u, '')
}
/** A running clock: whole seconds from the first, since the first seconds are the interesting ones. */
export function formatElapsed(ms: number): string {
  const seconds = Math.floor(Math.max(0, ms) / 1000)
  if (seconds < 60) return `${seconds}s`
  if (seconds < 3600) return `${Math.floor(seconds / 60)}m ${seconds % 60}s`
  return `${Math.floor(seconds / 3600)}h ${Math.floor((seconds % 3600) / 60)}m`
}
/** "45k tokens", "900 tokens". */
export function formatTokens(count: number): string {
  return `${formatTokenCount(count)} tokens`
}

function laneDurationMs(lane: AgentLane): number | undefined {
  if (lane.completedAt !== undefined) return Math.max(0, lane.completedAt - lane.startedAt)
  return lane.agent?.usage?.durationMs || undefined
}

/**
 * Where an agent stands, in words and ink: "Working · 42s" in the accent
 * while it runs; "Done in 1m 29s", "Failed after 9s" (error ink), "Stopped
 * after 3m", or "Ran in the background" for one whose end was never recorded.
 */
export function laneStatus(lane: AgentLane, now: number): { text: string; tone: 'working' | 'failed' | 'quiet' } {
  const state = laneGlyphState(lane)
  const statusWords = copy.phone.conversations.subagentLogic
  if (state === 'working') return { text: statusWords.workingFor(formatElapsed(now - lane.startedAt)), tone: 'working' }
  if (state === 'unknown') return { text: statusWords.ranInTheBackground, tone: 'quiet' }
  const duration = laneDurationMs(lane)
  const took = duration !== undefined ? formatDuration(duration) : undefined
  if (lane.outcome === 'declined') return { text: statusWords.declined, tone: 'quiet' }
  if (state === 'failed') return { text: took ? statusWords.failedAfter(took) : statusWords.failed, tone: 'failed' }
  if (state === 'stopped') return { text: took ? statusWords.stoppedAfter(took) : statusWords.stopped, tone: 'quiet' }
  return { text: took ? statusWords.doneIn(took) : statusWords.done, tone: 'quiet' }
}

/** What it is doing right now, while it runs: its own summary, else its latest tool. */
export function laneNow(lane: AgentLane): string {
  if (lane.status !== 'running') return ''
  return lane.agent?.progressSummary ?? (lane.agent?.lastToolName ? `using ${lane.agent.lastToolName}` : '')
}

/** The report's first line of prose, with the markdown that opens it dropped. */
export function reportPreview(report: string | undefined): string {
  const line = report?.split(/\r?\n/u).find((candidate) => candidate.trim()) ?? ''
  return line
    .trim()
    .replace(/^(?:#{1,6}\s+|[-*+]\s+|>\s*|\d+[.)]\s+)/u, '')
    .replace(/^(\*\*|__)(.+)\1$/u, '$2')
    .trim()
}

/** The line under an agent in a list: what it is doing now, why it failed, or what it found. */
export function laneDetail(lane: AgentLane): { text: string; error: boolean } {
  if (lane.status === 'running') {
    const now = laneNow(lane)
    return { text: now ? copy.phone.conversations.subagentLogic.now(now) : '', error: false }
  }
  if (lane.agent?.error) return { text: lane.agent.error, error: laneGlyphState(lane) === 'failed' }
  return { text: reportPreview(lane.report), error: false }
}

/** How many steps it took: what it reported, else the calls seen. */
export function laneStepCount(lane: AgentLane): number {
  return lane.agent?.usage?.toolUses || lane.steps.length
}

/**
 * Where an agent's own words go in its thread: each before the first step it
 * started after, as a turn's prose sits before the tools it explains, and the
 * rest after the last step. The last thing a finished agent says is its
 * report, which the thread shows as the report, so it is not said twice.
 */
export function placeAgentMessages(lane: AgentLane): {
  beforeSteps: { text: string; beforeToolUseId: string }[]
  afterSteps: string[]
} {
  const beforeSteps: { text: string; beforeToolUseId: string }[] = []
  const afterSteps: string[] = []
  for (const message of lane.messages) {
    const next = lane.steps.find((step) => step.startedAt !== undefined && step.startedAt > message.at)
    if (next) beforeSteps.push({ text: message.text, beforeToolUseId: next.id })
    else afterSteps.push(message.text)
  }
  const report = lane.report?.trim()
  const last = afterSteps.at(-1)?.trim()
  if (lane.status !== 'running' && report && last && report.startsWith(last.slice(0, 200))) afterSteps.pop()
  return { beforeSteps, afterSteps }
}

/**
 * An agent's own steps as its thread lays them out: runs cut by its words, as
 * a chat's are, with the words after its last step kept apart, and the run that
 * it is at work in now. It is in none while it only waits for one of
 * `children`, the agents that it sent off itself.
 */
export function agentWork(
  lane: AgentLane,
  children: readonly AgentLane[],
  standsApart: (tool: RowTool) => boolean,
): { blocks: WorkBlock<RowTool>[]; afterSteps: string[]; liveRun: string | null } {
  const { beforeSteps, afterSteps } = placeAgentMessages(lane)
  const parts = lane.steps.flatMap((step): (WorkItem<RowTool> | WorkWords)[] => [
    ...beforeSteps
      .filter((message) => message.beforeToolUseId === step.id)
      .map((message, index) => ({ kind: 'words' as const, id: `${step.id}:${index}`, text: message.text })),
    { kind: 'step', id: step.id, step },
  ])
  const blocks = foldWork(parts, (tool) => {
    if ((tool.name === 'GenerateImage' && tool.status !== 'error') || standsApart(tool)) return 'apart'
    const place = knowledgePlace(tool, knowledgeReadMissed(tool))
    return place === 'steps' ? 'run' : place
  })
  const agents = children.map(({ status, agent }) => ({ subagentLane: true, status, agent }))
  const liveRun = lane.status === 'running' && !afterSteps.length ? workingRunId(blocks, agents) : null
  return { blocks, afterSteps, liveRun }
}

/** The working line's words: "2 subagents working" while they run, else "Working". */
export function workingLabel(lanes: AgentLane[]): string {
  const running = lanes.filter((lane) => lane.status === 'running').length
  if (!running) return copy.phone.conversations.subagentLogic.working
  return copy.phone.conversations.subagentLogic.subagentsWorking(running)
}

/**
 * The working line once the turn is over and something still works: "2
 * agents working in background", or "Working in background" for a monitor
 * that will wake the agent. The agents are the more of those the transcript
 * shows running and those the desktop lists (`listedAgents`), since either
 * may be ahead of the other.
 */
export function backgroundWorkLabel(lanes: AgentLane[], listedAgents = 0): string {
  const running = Math.max(lanes.filter((lane) => lane.status === 'running').length, listedAgents)
  if (!running) return copy.phone.conversations.subagentLogic.workingInBackground
  return copy.phone.conversations.subagentLogic.subagentsWorkingInBackground(running)
}

// Said for the agents every Claude session has, when the session has not
// described them itself.
const BUILT_IN_AGENT_TYPES: Record<string, string> = {
  Explore: copy.phone.conversations.subagentLogic.aReadOnlyHelperThat,
  Plan: copy.phone.conversations.subagentLogic.aReadOnlyHelperThat2,
  'general-purpose': copy.phone.conversations.subagentLogic.aHelperThatTakesOn,
}
/** What an agent of this type is for, in a sentence, when anything says. */
export function agentTypeDescription(type: string | undefined, described: Record<string, string>): string | undefined {
  if (!type) return undefined
  const text = described[type] ?? BUILT_IN_AGENT_TYPES[type]
  if (!text) return undefined
  // A provider's description is written for the model choosing an agent and
  // runs long; its first sentence says what the agent is.
  const sentence = /^[\s\S]*?[.!?](?=\s|$)/u.exec(text.trim())?.[0] ?? text.trim()
  return sentence.length > 180 ? `${sentence.slice(0, 179).trimEnd()}…` : sentence
}

/**
 * What the agent's own Stop offers, or null where it offers none: an agent
 * that has ended, a desktop that cannot stop one by itself
 * (`conversation-stop-subagent`) or a pairing that may only follow, and a
 * chat whose CLI cannot (its listed `capabilities.stopSubagent`). The
 * desktop's turn Stop spares a chat's agents where this one is offered, so it
 * is the only way to stop one from the phone. Taken, it says "Stopping" until
 * the agent reports its end; with the chat offline it waits for the link.
 */
export function agentStopOffer(
  lane: Pick<AgentLane, 'status'>,
  chat: { stopsAgents: boolean; chatCanStop: boolean; live: boolean; stopping: boolean },
): { label: string; disabled: boolean } | null {
  if (lane.status !== 'running' || !chat.stopsAgents || !chat.chatCanStop) return null
  if (chat.stopping) return { label: copy.phone.conversations.subagentLogic.stopping, disabled: true }
  return { label: copy.phone.conversations.subagentLogic.stopThisSubagent, disabled: !chat.live }
}

/**
 * Whether the person can write to an agent, the phone's reading of the desktop's
 * rule (subagentDelivery.ts): a box only where a message arrives, and otherwise
 * no box, only the way to the chat and why. A running agent and a finished one
 * take a message; one the person stopped is refused by its CLI, and nothing
 * proved one that failed or whose end was not recorded.
 */
export function agentMessageOffer(
  lane: Pick<AgentLane, 'status' | 'outcome' | 'agent'>,
  chat: { messagesAgents: boolean; chatCanMessage: boolean | undefined },
): { kind: 'box' } | { kind: 'bar'; why: string } {
  if (!chat.messagesAgents) return { kind: 'bar', why: copy.phone.conversations.subagentLogic.thisDesktopCannotPassA }
  if (chat.chatCanMessage === undefined)
    return { kind: 'bar', why: copy.phone.conversations.subagentLogic.theChatIsAtRest }
  if (!chat.chatCanMessage) return { kind: 'bar', why: copy.phone.conversations.subagentLogic.thisChatHasNoWay }
  if (lane.agent?.canContinue === false) return { kind: 'bar', why: copy.phone.conversations.subagentLogic.itsHarnessSaysItCannot }
  if (!lane.agent?.taskId)
    return {
      kind: 'bar',
      why:
        lane.status === 'running'
          ? copy.phone.conversations.subagentLogic.itHasNotStartedYet
          : copy.phone.conversations.subagentLogic.itsHarnessGaveNoWay,
    }
  if (lane.outcome === 'declined') return { kind: 'bar', why: copy.phone.conversations.subagentLogic.itWasDeclinedBeforeIt }
  const state = lane.agent.state
  if (state === 'running' || state === 'completed') return { kind: 'box' }
  if (state === 'stopped') return { kind: 'bar', why: copy.phone.conversations.subagentLogic.itWasStoppedAndA }
  if (state === 'failed') return { kind: 'bar', why: copy.phone.conversations.subagentLogic.itFailedAndNothingSays }
  return { kind: 'bar', why: copy.phone.conversations.subagentLogic.howItEndedWasNever }
}
