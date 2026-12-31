import { agentsAbove } from '../../../shared/conversation/subagentPath'
import { openLinkedSubagent } from '../components/panels/agentChat/subagentViewStack'
import { chatViewOfWorkspace } from '../store/windowChatViews'
import { useWorkspaceStore } from '../store/workspaceStore'
import { focusAgentTab, revealAgentTab, setSubagentOpener, type AgentTabRevealTarget } from './modelRegistry'

setSubagentOpener((workspaceId, agentId) => {
  const record = useWorkspaceStore.getState().workspaces.find((candidate) => candidate.id === workspaceId)
  const above = agentsAbove(record?.agents ?? {}, agentId)
  if (!above?.[0]) return false
  focusAgentTab(workspaceId, above[0])
  openLinkedSubagent(workspaceId, above, agentId)
  return true
})

// The one store-bound "show me this agent's terminal" path.
//
// Revealing an agent terminal is never just a layout mutation. A door-routed
// full-page surface (the Design door, epic 1704)
// paints an opaque layer OVER the workspace layers, which stay mounted and
// inert beneath it. So a caller that only
// asks the layout model to focus a tab succeeds — the tab really is selected —
// and the operator sees nothing at all, because the surface is still on top.
// Activating the workspace is what clears `activeGlobalSurface`
// (workspacesSlice.setActiveWorkspace), and it is the
// step every working reveal already takes: the session manager's
// `openSession` and the Reviews guide terminal.
//
// `revealAgentTab` then handles the second half — the live model when the
// workspace layer is mounted, the persisted layout plus a latched green flash
// when it is not (a workspace beyond the layer-retention window has no
// registered Model to mutate).
export function revealAgentTerminalTab(
  target: AgentTabRevealTarget,
  options: { activateWorkspace?: boolean } = {},
): boolean {
  // Activating is what clears a door surface, so it is the default and every
  // operator-facing reveal keeps it. `activateWorkspace: false` is for a tab
  // that must EXIST without the operator being moved into it — the main-owned
  // agent-launch projection minting the tab for an agent launched into
  // a rail-hidden host (an Automations host). Jumping the view
  // into one of those on every background launch, or on every window open that
  // discovers one still running, would strand the operator in a workspace the
  // rail cannot navigate back to.
  const activateWorkspace = options.activateWorkspace ?? true
  return revealAgentTab(target, {
    // The record's agents, and the layout of its chat's view.
    getWorkspace: (workspaceId) => {
      const state = useWorkspaceStore.getState()
      const workspace = state.workspaces.find((candidate) => candidate.id === workspaceId)
      const view = chatViewOfWorkspace(state, workspaceId)
      return workspace && view ? { id: workspace.id, agents: workspace.agents, layoutModel: view.layoutModel } : null
    },
    setActiveWorkspace: (workspaceId) => {
      if (!activateWorkspace) return
      useWorkspaceStore.getState().setActiveWorkspace(workspaceId)
    },
    updateLayout: (workspaceId, layoutModel) => useWorkspaceStore.getState().updateLayout(workspaceId, layoutModel),
  })
}
