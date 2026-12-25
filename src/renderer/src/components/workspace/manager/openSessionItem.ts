import type { AgentId, AgentState } from '../../../../../shared/agent-state'
import type { WorkspaceId } from '../../../../../shared/workspace'
import {
  agentCliSupportsConversationResume,
  agentCliUsesStableSessionIdForResume,
  type ResumeCapabilities,
} from '../../../../../shared/agent-cli-resume'
import type { SessionItem } from '../topbar/SessionsPopover'

// What Open does on a row of the Sessions list: bring its chat to the front
// and focus the tab that holds the session.

export type OpenSessionHost = {
  terminalStatus: (sessionId: string) => Promise<{ processAlive: boolean }>
  /** Drop a row whose process is gone. */
  forgetSession: (sessionId: string) => void
  updateAgent: (workspaceId: WorkspaceId, agentId: AgentId, patch: Partial<AgentState>) => void
  resumeCapabilities: (cli: string) => ResumeCapabilities | undefined
  /** Bring the chat to the front and close the list. */
  showWorkspace: (workspaceId: WorkspaceId) => void
  focusAgentTab: (workspaceId: WorkspaceId, agentId: AgentId, name: string) => boolean
  focusTerminalTab: (workspaceId: WorkspaceId, terminalId: string, name: string) => boolean
}

export async function openSessionItem(item: SessionItem, host: OpenSessionHost): Promise<void> {
  // A detached row has no workspace to activate and no pane to focus. The
  // surfaces that list it already withhold their open affordance, so this is
  // the defensive floor, not a silent fallback path.
  if (item.group.kind !== 'workspace') return
  const { workspace } = item.group
  // A session row can carry an agentId that has no workspace.agents record;
  // updateAgent would fabricate one and focusing its tab would open a pane
  // for it. For those rows activation is plain workspace focus only.
  const agentId = item.agentId && workspace.agents[item.agentId] ? item.agentId : null

  // A chat agent has no terminal behind its sessionId: the terminal runtime
  // calls every such id dead, and the launch flags are a terminal's.
  if (item.transport === 'terminal') {
    const { processAlive } = await host.terminalStatus(item.sessionId)
    if (!processAlive) host.forgetSession(item.sessionId)
    if (agentId) {
      const caps = host.resumeCapabilities(item.cli)
      host.updateAgent(
        workspace.id,
        agentId,
        processAlive
          ? {
              name: item.label,
              cli: item.cli,
              cliSessionId: item.sessionId,
              cliStartRequested: true,
              cliHasLaunched: true,
              cliResumeAvailable: agentCliSupportsConversationResume(caps) ? true : undefined,
              cliUsesStableSessionId: agentCliUsesStableSessionIdForResume(caps) ? true : undefined,
            }
          : { cliStartRequested: false, cliHasLaunched: false, cliOnboardingPromptSent: false },
      )
    }
    if (!processAlive) return
  }

  host.showWorkspace(workspace.id)
  const focusTab = (): boolean => {
    if (agentId) return host.focusAgentTab(workspace.id, agentId, item.label)
    return !item.terminalId || host.focusTerminalTab(workspace.id, item.terminalId, item.label)
  }
  // The chat's layout may mount only after the frame that shows it.
  requestAnimationFrame(() => {
    if (!focusTab()) window.setTimeout(focusTab, 0)
  })
}
