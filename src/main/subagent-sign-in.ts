import type { AgentFailure } from '../../packages/conversation-protocol/src/failure'
import type { AgentState } from '../shared/agent-state'
import type { ConversationSessionSummary } from '../shared/conversation-runtime'
import { subagentAwaitsSignIn } from '../shared/conversation/subagentStatus'

// What a finished sign-in does for the sub-agents that waited for it. A
// sub-agent whose CLI is not signed in ends as failed, and its parent's chat
// offers that CLI's sign-in beside it (`providers.signInStart`, naming the
// sub-agent). Once the sign-in has finished, the sub-agent is given its task
// again as a new round, which reports to its parent as any round does.
//
// It is done here, on the server that ran the sign-in, and not by the window
// that asked for it: a login finishes once however many windows watch it, and
// a window can be closed before it does. One sign-in serves every sub-agent of
// the same parent that waited for the same CLI in the same setup.

type ChatRef = { workspaceId: string; agentId: string }

export type SubagentSignInDeps = {
  agentsOf(workspaceId: string): Readonly<Record<string, AgentState>> | null
  /** A chat's newest session, if it has one. */
  session(chat: ChatRef): ConversationSessionSummary | undefined
  /** The CLI that a chat's agent runs on. */
  cliOf(agent: AgentState): string | null
  /** The setup whose config folder a chat's CLI reads its sign-in from. */
  setupOf(chat: ChatRef): string
  /** The last message that a chat was sent, up to `until`. */
  lastMessage(chat: ChatRef, until: number): Promise<string | null>
  /** End a chat's process, so that the next one reads the new sign-in. */
  rest(sessionId: string): Promise<unknown>
  /** Start the next round of its task and link it to its parent. Null when it has not ended. */
  beginRound(chat: ChatRef, taskLine: string): number | null
  /** Send a task as BuildDog's message; settles when its turn ends, or when it is refused. */
  send(
    chat: ChatRef,
    message: string,
    commandId: string,
  ): Promise<{ ok: true } | { ok: false; message: string; failure?: AgentFailure }>
  fail(chat: ChatRef, message: string, refused: { failure?: AgentFailure; task: string }): void
  log(message: string): void
}

export type SubagentSignIns = {
  /** The CLI of `chat` has just been signed in: a sub-agent, or the chat whose sub-agents wait. */
  signedIn(chat: ChatRef): Promise<void>
}

export function createSubagentSignIns(deps: SubagentSignInDeps): SubagentSignIns {
  // The sub-agents that are being given their task again right now. A second
  // sign-in that finishes meanwhile leaves them: ending their process a second
  // time could end the round that the first one has just started.
  const starting = new Set<string>()

  function waiting(chat: ChatRef): AgentState | null {
    const agent = deps.agentsOf(chat.workspaceId)?.[chat.agentId]
    return agent?.subagentOf && subagentAwaitsSignIn(agent, deps.session(chat)) ? agent : null
  }

  /** Start the round that has the task again, and answer with that task; null where it no longer waits for one. */
  async function startRound(chat: ChatRef, endedAt: number): Promise<string | null> {
    const task = waiting(chat)?.subagentEnd?.unsentTask ?? (await deps.lastMessage(chat, endedAt))
    if (!task?.trim()) {
      // not-copy: this only goes to the log, which no window shows.
      deps.log(`Sub-agent ${chat.agentId} was not resumed after a sign-in: its task was not found`)
      return null
    }
    const stillWaits = () => {
      const agent = waiting(chat)
      return agent?.subagentEnd?.at === endedAt ? agent : null
    }
    // Read again after each wait: by now its parent may have stopped it, given
    // it another task or gone away. Nothing is awaited between the last look
    // and the round's start.
    const session = deps.session(chat)
    if (stillWaits() && session && session.status !== 'stopped') await deps.rest(session.sessionId)
    const agent = stillWaits()
    if (!agent) return null
    const line = agent.subagentRound?.task ?? agent.subagentOf?.task ?? ''
    return deps.beginRound(chat, line) === null ? null : task
  }

  async function carryOn(chat: ChatRef): Promise<void> {
    const end = waiting(chat)?.subagentEnd
    const key = JSON.stringify([chat.workspaceId, chat.agentId])
    if (!end || starting.has(key)) return
    starting.add(key)
    let task: string | null
    try {
      task = await startRound(chat, end.at)
    } finally {
      starting.delete(key)
    }
    if (task === null) return
    let sent: Awaited<ReturnType<SubagentSignInDeps['send']>>
    try {
      sent = await deps.send(chat, task, `sign-in-resume:${chat.agentId}:${end.at}`)
    } catch (error) {
      sent = { ok: false, message: error instanceof Error ? error.message : String(error) }
    }
    if (!sent.ok) deps.fail(chat, sent.message, { ...(sent.failure ? { failure: sent.failure } : {}), task })
  }

  async function signedIn(chat: ChatRef): Promise<void> {
    const agents = deps.agentsOf(chat.workspaceId)
    const named = agents?.[chat.agentId]
    if (!agents || !named) return
    const parentId = named.subagentOf?.agentId ?? chat.agentId
    const cli = deps.cliOf(named)
    const setup = deps.setupOf(chat)
    const waiting = Object.entries(agents)
      .filter(([, agent]) => agent?.subagentOf?.agentId === parentId && deps.cliOf(agent) === cli)
      .map(([agentId]) => ({ workspaceId: chat.workspaceId, agentId }))
      .filter((child) => deps.setupOf(child) === setup)
    await Promise.all(
      waiting.map((child) =>
        carryOn(child).catch((error: unknown) =>
          deps.log(
            // not-copy: this only goes to the log, which no window shows.
            `Sub-agent ${child.agentId} was not resumed after a sign-in: ${error instanceof Error ? error.message : String(error)}`,
          ),
        ),
      ),
    )
  }

  return { signedIn }
}
