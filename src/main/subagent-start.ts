import type { AgentFailure } from '../../packages/conversation-protocol/src/failure'
import { defaultAgent, type AgentState, type AgentStarter, type QueuedSubagentStart } from '../shared/agent-state'
import { newAgentIdSuffix } from '../shared/agent-ids'
import type { ConversationSessionSummary } from '../shared/conversation-runtime'
import {
  CONVERSATION_DEFAULT_MODEL_ID,
  cliForConversationProvider,
  conversationProviderForCli,
} from '../shared/conversation-harness'
import { subagentEnded, subagentStatusOf } from '../shared/conversation/subagentStatus'
import { copy } from '../shared/copy'
import { errorMessage } from '../shared/errors'
import { slugifyWorktreeName } from '../shared/worktree-paths'
import { NOT_TOLD_UNAVAILABLE, type LaunchedAgentLink, type LaunchLinkResult } from './agent-launch-notices'
import {
  LAUNCH_NOT_WANTED,
  type ConversationLaunchRequest,
  type ConversationLaunchService,
} from './conversation-launch-service'
import type { SubagentLifecycle, SubagentRound } from './subagent-lifecycle'

/**
 * Starting a chat's sub-agents, and giving one that has ended another task: at
 * once when a tool asks for it (automation/subagent-tools.ts), or when its turn
 * comes. At most so many of one chat's sub-agents run at once. An ordinary
 * chat's agent is refused past that. A project's agent hands out all of the
 * project's work, so past it the next ones wait on the record
 * (`AgentState.subagentQueued`) and start by themselves, the oldest first, as
 * the running ones end. They still wait after a restart.
 */

type ChatRef = { workspaceId: string; agentId: string }

export type SubagentStarterDeps = {
  launch: ConversationLaunchService['launch']
  agentsOf(workspaceId: string): Readonly<Record<string, AgentState>> | null
  /** Every workspace on record, for the ones that waited when the app last quit. */
  workspaceIds?(): string[]
  session(workspaceId: string, agentId: string): ConversationSessionSummary | undefined
  /** Write a sub-agent that waits, new or changed. */
  writeAgent?(chat: ChatRef, agent: Partial<AgentState>): { ok: boolean; message?: string }
  /** How many sub-agents of this chat may run at once. */
  maxRunning(parent: ChatRef): number
  linkLaunchedAgent?: (link: LaunchedAgentLink) => LaunchLinkResult
  subagents?: Pick<SubagentLifecycle, 'fail' | 'beginRound'>
  /** Tell the parent of one that could not start, or not take its next task, after its call was answered. */
  reportFailed?(chat: ChatRef, message: string): void
  sendTask?: (
    chat: ChatRef,
    message: string,
    starter: AgentStarter,
  ) => Promise<{ ok: true } | { ok: false; message: string; failure?: AgentFailure }>
  /** End the session of one that was stopped while it was being started. */
  rest?(sessionId: string): Promise<unknown>
  /** The threads of a project that are chats on other machines. Absent, none can be. */
  elsewhere?: SubagentsElsewhere
  now?: () => number
  log?: (message: string) => void
}

/** What starting a thread on another machine needs of it (server/projects/elsewhere-threads.ts). */
export type SubagentsElsewhere = {
  has(chat: ChatRef): boolean
  /** Its machine is not there: it holds no place, and one that waits for its turn is passed over. */
  away(chat: ChatRef): boolean
  /** Make the chat of one that is listed. `away`: its machine was not there, and it still waits. */
  launch(chat: ChatRef): Promise<{ ok: true } | { ok: false; code: string; message: string; away?: true }>
  /** It failed after its call was answered: write that down, and tell its parent. */
  fail(chat: ChatRef, message: string): void
  /** Take one that never started off the list. */
  drop(chat: ChatRef): void
}

export type NewSubagent = {
  parent: ChatRef
  name: string
  /** What the panel calls its task (`taskLineOf`). */
  taskLine: string
  start: QueuedSubagentStart
}

export type SubagentStarted =
  { ok: true; agentId: string; linked: LaunchLinkResult } | { ok: false; code: string; message: string; away?: true }

export type SubagentStarter = ReturnType<typeof createSubagentStarter>

const TASK_LINE_MAX_CHARS = 200
/**
 * How long a start on another machine is waited for. Past it (a repository is
 * being cloned there, a container made) the call answers, and the thread's
 * own row, status and notice say what becomes of it.
 */
const ELSEWHERE_ANSWER_MS = 20_000

/** What the panel calls a task: its first line that says anything. */
export function taskLineOf(task: string): string {
  const line = task.split('\n').find((candidate) => candidate.trim()) ?? ''
  return line.trim().slice(0, TASK_LINE_MAX_CHARS)
}

/** What the worktree of its own that a task runs in is called, so that its branch says which task it is. */
export const subagentWorktreeName = (name: string): string => slugifyWorktreeName(name).slice(0, 40) || 'subagent'

// A refusal that the caller can act on stays itself.
const NAMED_REFUSALS = ['unsupported_effort', 'cli_not_conversational', 'worktree_unavailable']

export function createSubagentStarter(deps: SubagentStarterDeps) {
  const now = deps.now ?? Date.now
  const words = copy.main.automation.subagentTools
  // Starts in flight, by parent, so a burst of calls cannot pass the limit
  // before any of its chats is on the record.
  const starting = new Map<string, number>()
  const keyOf = (chat: ChatRef) => `${chat.workspaceId}\u0000${chat.agentId}`

  const childrenOf = (parent: ChatRef): [string, AgentState][] =>
    Object.entries(deps.agentsOf(parent.workspaceId) ?? {}).filter(
      ([, agent]) => agent?.subagentOf?.agentId === parent.agentId,
    )

  /** How many of a chat's sub-agents run or are starting. One that waits for its turn does not. */
  function running(parent: ChatRef): number {
    const live = childrenOf(parent).filter(([agentId, agent]) => {
      if (deps.elsewhere?.away({ workspaceId: parent.workspaceId, agentId })) return false
      const status = subagentStatusOf(agent, deps.session(parent.workspaceId, agentId))
      return status !== 'queued' && !subagentEnded(status)
    })
    return live.length + (starting.get(keyOf(parent)) ?? 0)
  }

  /** Whether the next one has to wait: as many run as may, or others wait already and go before it. */
  const mustWait = (parent: ChatRef): boolean =>
    running(parent) >= deps.maxRunning(parent) || waiting(parent).length > 0

  const link = (parent: ChatRef, child: ChatRef, name: string, cli: string | undefined, sessionId?: string) =>
    deps.linkLaunchedAgent
      ? deps.linkLaunchedAgent({
          parent,
          child: {
            ...child,
            sessionId: sessionId ?? child.agentId,
            transport: 'conversation',
            name,
            subagent: true,
            ...(deps.elsewhere?.has(child) ? { elsewhere: true as const } : {}),
            ...(cli ? { cli } : {}),
          },
        })
      : { linked: false as const, reason: NOT_TOLD_UNAVAILABLE }

  /** Start one now. `listedAs` is the id that one which waited is already listed under. */
  async function start(child: NewSubagent, listedAs?: string): Promise<SubagentStarted> {
    if (child.start.elsewhere) return startElsewhere(child, listedAs)
    const { parent, name, taskLine, start } = child
    const parentAgent = deps.agentsOf(parent.workspaceId)?.[parent.agentId]
    const parentWorktree = parentAgent?.execution?.mode === 'worktree' ? parentAgent.execution.cwd?.trim() : undefined
    const folder = start.folder ?? parentWorktree
    // The first send can fail before the launch has answered with the id.
    let childId: string | undefined
    let firstSendFailed: { message: string; failure?: AgentFailure } | undefined
    // One that waited is on the record already, where it can be stopped, or
    // deleted with its chat, while its worktree is still being cut.
    const stillWanted = (): boolean => {
      const listed = listedAs ? deps.agentsOf(parent.workspaceId)?.[listedAs] : undefined
      return !listedAs || (listed !== undefined && listed.subagentEnd?.status !== 'stopped')
    }
    const request = (ownWorktree: boolean): ConversationLaunchRequest => ({
      startedBy: start.startedBy,
      // The parent agent's task, which the extensions' prompt hooks check.
      promptHookAs: { inputKind: 'subagent', from: 'agent' },
      workspaceId: parent.workspaceId,
      cli: start.cli,
      prompt: start.prompt,
      name,
      ...(listedAs ? { agentId: listedAs, stillWanted } : {}),
      ...(start.cliModel ? { cliModel: start.cliModel } : {}),
      ...(start.effort ? { reasoningEffort: start.effort } : {}),
      // One of its own, or where the parent works when that is a worktree.
      ...(ownWorktree ? { newWorktree: true, worktreeName: subagentWorktreeName(name) } : {}),
      ...(ownWorktree && start.folder ? { worktreeOf: start.folder } : {}),
      ...(!ownWorktree && folder ? { worktreePath: folder } : {}),
      ...(start.permissionPreset ? { permissionPreset: start.permissionPreset } : {}),
      ...(start.limit ? { limit: start.limit } : {}),
      ...(start.mode ? { mode: start.mode } : {}),
      subagentOf: { agentId: parent.agentId, startedAt: now(), task: taskLine },
      ...(start.readOnly ? { subagentReadOnly: true } : {}),
      onFirstSendFailed: (message, failure) => {
        const refused = { ...(failure ? { failure } : {}), task: start.prompt }
        if (childId) deps.subagents?.fail({ workspaceId: parent.workspaceId, agentId: childId }, message, refused)
        else firstSendFailed = { message, ...(failure ? { failure } : {}) }
      },
    })
    let launched: Awaited<ReturnType<SubagentStarterDeps['launch']>>
    const startKey = keyOf(parent)
    starting.set(startKey, (starting.get(startKey) ?? 0) + 1)
    try {
      launched = await deps.launch(request(start.worktree === true))
      // Nobody asked for the worktree by name, so a project with no repository
      // to cut one of runs the task in its folder. One that has a repository
      // does not: threads that thought they were apart would work over each other.
      if (!launched.ok && launched.nothingToCut && start.worktree && start.worktreeOptional)
        launched = await deps.launch(request(false))
    } catch (error) {
      return { ok: false, code: 'launch_failed', message: errorMessage(error, words.theSubAgentCouldNot) }
    } finally {
      const left = (starting.get(startKey) ?? 1) - 1
      if (left > 0) starting.set(startKey, left)
      else starting.delete(startKey)
      // A start that failed before it wrote anything frees its place without a word on the record.
      if (!listedAs) queueMicrotask(() => pump(parent.workspaceId))
    }
    if (!stillWanted()) {
      if (launched.ok) await deps.rest?.(launched.sessionId).catch(() => undefined)
      return { ok: false, code: LAUNCH_NOT_WANTED, message: words.theSubAgentCouldNot }
    }
    // Its CLI is not signed in, so it never started. It stays a sub-agent of
    // this chat, ended, for the person to sign in beside it.
    const signedOut = !launched.ok && deps.subagents ? launched.signedOut : undefined
    if (!launched.ok && !signedOut) {
      // A start that failed has already taken its record back out.
      return {
        ok: false,
        code: NAMED_REFUSALS.includes(launched.code) ? launched.code : 'launch_failed',
        message: launched.message,
      }
    }
    const started = launched.ok ? launched : { ...signedOut!, sessionId: signedOut!.agentId }
    const chat = { workspaceId: parent.workspaceId, agentId: started.agentId }
    childId = started.agentId
    if (!launched.ok) deps.subagents?.fail(chat, launched.message, signedOut)
    else if (firstSendFailed)
      deps.subagents?.fail(chat, firstSendFailed.message, { ...firstSendFailed, task: start.prompt })
    return {
      ok: true,
      agentId: started.agentId,
      linked: link(parent, chat, started.name, start.cli, started.sessionId),
    }
  }

  /**
   * Start one on another machine. It is listed before anything is asked of that
   * machine, so that a start that a restart cuts short is found again. One that
   * is refused at once was never there.
   */
  async function startElsewhere(child: NewSubagent, listedAs?: string): Promise<SubagentStarted> {
    const { elsewhere } = deps
    const listed = listedAs ? null : list(child)
    if (!elsewhere || (listed && !listed.ok))
      return {
        ok: false,
        code: 'launch_failed',
        message: (listed?.ok === false && listed.message) || words.theSubAgentCouldNot,
      }
    const chat = { workspaceId: child.parent.workspaceId, agentId: listedAs ?? listed!.agentId }
    const launching = elsewhere.launch(chat)
    // Linked when it was listed, while its parent had a session to be told in.
    if (listedAs) {
      const made = await launching
      return made.ok ? { ok: true, agentId: listedAs, linked: { linked: true } } : made
    }
    let timer: ReturnType<typeof setTimeout> | undefined
    const made = await Promise.race([
      launching,
      new Promise<null>((resolve) => (timer = setTimeout(() => resolve(null), ELSEWHERE_ANSWER_MS))),
    ])
    clearTimeout(timer)
    if (made?.ok === false) {
      elsewhere.drop(chat)
      queueMicrotask(() => pump(chat.workspaceId))
      return { ok: false, code: made.code, message: made.message }
    }
    if (!made)
      void launching.then((late) => {
        if (!late.ok && !late.away && late.code !== LAUNCH_NOT_WANTED) elsewhere.fail(chat, late.message)
      })
    return { ok: true, agentId: chat.agentId, linked: link(child.parent, chat, child.name, child.start.cli) }
  }

  /**
   * Give one that has ended its next task, as the next turn of its session.
   * Null for one that is not ended. Nothing is awaited before the round is
   * written, so a second resume of the same one reads it as starting.
   */
  function resume(
    chat: ChatRef,
    task: string,
    startedBy: AgentStarter,
  ): { round: SubagentRound; linked: LaunchLinkResult } | null {
    const agent = deps.agentsOf(chat.workspaceId)?.[chat.agentId]
    const lifecycle = deps.subagents
    const parentId = agent?.subagentOf?.agentId
    if (!agent || !parentId || !lifecycle || !deps.sendTask) return null
    const summary = deps.session(chat.workspaceId, chat.agentId)
    const cli = cliForConversationProvider(agent.conversation?.providerId ?? summary?.providerId)
    const round = lifecycle.beginRound(chat, taskLineOf(task))
    if (!round) return null
    // The parent hears this round's end as it heard the first's. Linked again
    // under the session it has now; a resume moves it to a new one, which the
    // link finds by the chat.
    const linked = link(
      { workspaceId: chat.workspaceId, agentId: parentId },
      chat,
      agent.name,
      cli ?? undefined,
      summary?.sessionId,
    )
    // Settles when the round's turn does: a refusal, or a send that never
    // reached the chat, ends the round as failed, which a turn that ran has
    // already ended (and then this changes nothing). The parent's call was
    // answered long ago, and no turn says that this one never began.
    const refused = (message: string, why?: { failure?: AgentFailure; task: string }) => {
      const now = deps.agentsOf(chat.workspaceId)?.[chat.agentId]
      const ended = !now || now.subagentEnd !== undefined || now.subagentRound?.n !== round.n
      lifecycle.fail(chat, message, why)
      if (!ended) deps.reportFailed?.(chat, message)
    }
    void deps.sendTask(chat, task, startedBy).then(
      (sent) => {
        if (!sent.ok) refused(sent.message, { ...(sent.failure ? { failure: sent.failure } : {}), task })
      },
      (error: unknown) => refused(errorMessage(error, words.theTaskDidNotReach)),
    )
    return { round, linked }
  }

  // ── Waiting for a turn ───────────────────────────────────────────────────

  /** Put one on the record, to be started. */
  function list({
    parent,
    name,
    taskLine,
    start,
  }: NewSubagent): { ok: true; agentId: string } | { ok: false; message: string } {
    const agentId = `agent-${start.cli}-${newAgentIdSuffix()}`
    const child = { workspaceId: parent.workspaceId, agentId }
    const at = now()
    const written = deps.writeAgent?.(child, {
      ...defaultAgent(agentId, name),
      runtimeKind: 'conversation',
      conversation: {
        providerId: conversationProviderForCli(start.cli)!,
        modelId: start.cliModel ?? CONVERSATION_DEFAULT_MODEL_ID,
      },
      ...(start.permissionPreset ? { cliPermissionPreset: start.permissionPreset } : {}),
      ...(start.readOnly ? { subagentReadOnly: true as const } : {}),
      startedBy: start.startedBy,
      subagentOf: { agentId: parent.agentId, startedAt: at, task: taskLine },
      subagentQueued: { at, start },
    })
    return written?.ok ? { ok: true, agentId } : { ok: false, message: written?.message ?? words.theSubAgentCouldNot }
  }

  /** List one that starts when its turn comes, and answer its id. */
  function wait(child: NewSubagent): SubagentStarted {
    const listed = list(child)
    if (!listed.ok) return { ok: false, code: 'launch_failed', message: listed.message }
    const { parent, name, start } = child
    const { agentId } = listed
    // Linked now, while its parent has a session to be told in, so that it hears of one that never started too.
    return { ok: true, agentId, linked: link(parent, { workspaceId: parent.workspaceId, agentId }, name, start.cli) }
  }

  /** The same for the next task of one that has ended. */
  function waitToResume(chat: ChatRef, task: string): boolean {
    return deps.writeAgent?.(chat, { subagentQueued: { at: now(), resume: task } }).ok === true
  }

  const waiting = (parent: ChatRef) =>
    childrenOf(parent)
      .filter(([agentId, agent]) => {
        const chat = { workspaceId: parent.workspaceId, agentId }
        return agent.subagentQueued && !begun.has(keyOf(chat)) && !deps.elsewhere?.away(chat)
      })
      .sort(([, a], [, b]) => a.subagentQueued!.at - b.subagentQueued!.at)
  const begun = new Set<string>()

  async function begin(parent: ChatRef, agentId: string, agent: AgentState): Promise<void> {
    const chat = { workspaceId: parent.workspaceId, agentId }
    const queued = agent.subagentQueued!
    if ('resume' in queued) {
      // The round it begins ends the wait, in the same change of the record.
      if (!resume(chat, queued.resume, agent.startedBy ?? { kind: 'nobody' }))
        deps.writeAgent?.(chat, { subagentQueued: undefined })
      return
    }
    const started = await start(
      { parent, name: agent.name, taskLine: agent.subagentOf?.task ?? '', start: queued.start },
      agentId,
    )
    if (started.ok || started.away || started.code === LAUNCH_NOT_WANTED) return
    deps.subagents?.fail(chat, started.message)
    deps.reportFailed?.(chat, started.message)
  }

  /** Start the ones whose turn has come, among one workspace's agents. */
  function pump(workspaceId: string): void {
    const parents = new Set(
      Object.values(deps.agentsOf(workspaceId) ?? {}).flatMap((agent) =>
        agent?.subagentQueued && agent.subagentOf ? agent.subagentOf.agentId : [],
      ),
    )
    for (const agentId of parents) {
      const parent = { workspaceId, agentId }
      for (;;) {
        const next = waiting(parent)[0]
        if (!next || running(parent) >= deps.maxRunning(parent)) break
        const key = keyOf({ workspaceId, agentId: next[0] })
        begun.add(key)
        void begin(parent, ...next)
          .catch((error: unknown) => deps.log?.(`A sub-agent that waited did not start: ${errorMessage(error)}`))
          .finally(() => {
            begun.delete(key)
            pump(workspaceId)
          })
      }
    }
  }

  return {
    running,
    mustWait,
    start,
    resume,
    wait,
    waitToResume,
    pump,
    pumpAll: () => (deps.workspaceIds?.() ?? []).forEach((id) => pump(id)),
  }
}
