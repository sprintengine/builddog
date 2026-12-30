import type { GitWorkingChat } from '../../../packages/studio-protocol/src/public'
import { countWorkingTerminalAgents } from '../../main/quit-confirmation'
import type { ResolvedCheckoutFacts } from '../../main/checkout-resolve'
import { type AgentState, agentDisplayTitle, conversationWorkingRoot } from '../../shared/agent-state'
import type { ConversationSessionSummary } from '../../shared/conversation-runtime'
import { comparablePath } from '../../shared/host-paths'
import type { TerminalSessionSnapshot } from '../../shared/ipc/terminal'

export type WorkingChatsDeps = {
  sessions(): readonly ConversationSessionSummary[]
  /** The folder a live chat session runs in, or null. */
  sessionFolder(sessionId: string): string | null
  terminals(): ReadonlyArray<
    Pick<TerminalSessionSnapshot, 'kind' | 'processAlive' | 'suspended' | 'agentState' | 'activity'> &
      Partial<Pick<TerminalSessionSnapshot, 'workspaceId' | 'agentId' | 'cwd' | 'observedCheckout'>>
  >
  record(
    workspaceId: string,
  ): { name?: string; folderPath?: string | null; agents: Record<string, AgentState> } | null | undefined
  resolveCheckout(folder: string): Promise<ResolvedCheckoutFacts | null>
}

/** A turn under way, or stopped on a question the agent goes on from: files moving under it reach its work. */
const midTurn = (session: ConversationSessionSummary): boolean =>
  session.status === 'starting' ||
  session.status === 'active' ||
  session.status === 'awaiting_approval' ||
  session.turnStartedAt !== undefined ||
  (session.backgroundAgents ?? 0) > 0

/**
 * The chats whose agent is working in this checkout now, chat view or
 * terminal, each once by its chat: what a branch switch or a pull asks about
 * before it moves the files under them.
 */
export async function chatsWorkingIn(repoRoot: string, deps: WorkingChatsDeps): Promise<GitWorkingChat[]> {
  const folderOf = (workspaceId: string, agentId: string | null | undefined): string | null => {
    const record = deps.record(workspaceId)
    return conversationWorkingRoot(agentId ? record?.agents[agentId] : null, record?.folderPath)
  }
  // Every folder that a chat works in: its sub-agents may each have a worktree of their own.
  const working = new Map<string, Set<string>>()
  const worksIn = (workspaceId: string, folder: string): void =>
    void working.set(workspaceId, (working.get(workspaceId) ?? new Set<string>()).add(folder))
  for (const session of deps.sessions()) {
    if (!midTurn(session)) continue
    const folder = deps.sessionFolder(session.sessionId) ?? folderOf(session.workspaceId, session.agentId)
    if (folder) worksIn(session.workspaceId, folder)
  }
  for (const terminal of deps.terminals()) {
    if (!terminal.workspaceId || countWorkingTerminalAgents([terminal]) === 0) continue
    // Where the agent is now, which it says itself: it may have gone into a worktree.
    const folder = terminal.observedCheckout?.cwd ?? terminal.cwd ?? folderOf(terminal.workspaceId, terminal.agentId)
    if (folder) worksIn(terminal.workspaceId, folder)
  }
  const wanted = comparablePath(repoRoot)
  const here = await Promise.all(
    [...working].map(async ([workspaceId, folders]) => {
      const checkouts = await Promise.all([...folders].map((folder) => deps.resolveCheckout(folder).catch(() => null)))
      if (!checkouts.some((facts) => facts?.gitRoot && comparablePath(facts.gitRoot) === wanted)) return null
      return { workspaceId, name: agentDisplayTitle(null, deps.record(workspaceId)?.name) }
    }),
  )
  return here.filter((chat): chat is GitWorkingChat => chat !== null)
}
