import { createContext } from 'react'

import type { WorkspaceId } from '../../../../../shared/workspace'
import type { RemoteSessionOpenSpec } from '../otherMachines/remoteSessionsModel'
import type { ScheduledAgentRef } from '../sidebar/useRemoteScheduledAgents'

/** The page of every scheduled agent, in the main area. */
export const SCHEDULED_AGENTS_SURFACE_ID = 'scheduled-agents-page'

/** What the page opens elsewhere in its window, which only the window can do. */
export type ScheduledAgentsOpeners = {
  /** Its editor, where its time and its prompt are changed. */
  openAgent: (agent: ScheduledAgentRef) => void
  /** The chat that a run started on this computer. */
  openChat: (chat: WorkspaceId) => void
  /** The chat that a run started on another machine, by its address there. */
  openChatThere: (chat: RemoteSessionOpenSpec) => void
  /** New chat, on Scheduled agent. */
  newAgent: () => void
}

export const ScheduledAgentsOpenersContext = createContext<ScheduledAgentsOpeners | null>(null)
