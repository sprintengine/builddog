// Whether a chat compacts by itself before its prompt cache goes cold, as the
// marks that say so read it: the sidebar line, the agent tab and the composer's
// cache notice. Auto compact (main's conversation-auto-compact.ts) takes an
// idle Claude chat that is not settled, by the chat's own switch or, where it
// left that unset, by the app-wide default (Settings ▸ Agents). A chat opened
// here from another machine is compacted there, by that machine's switch and
// default, which its list says (`RemoteConversation.autoCompact`), whether this
// window keeps a record of it (a paired desktop's, an SSH machine's or a WSL
// distribution's) or only its address. A project's chat always does, by rules
// of its own ('project').

import { create } from 'zustand'

import type { Workspace, WorkspaceId } from '../../../../shared/workspace'
import { isSettledWorkspace } from '../../../../shared/workspace-lifecycle'
import { cliForConversationProvider } from '../../../../shared/conversation-harness'
import type { CompactsByItself } from '../../../../shared/prompt-cache'
import { useWorkspaceStore } from '../../store/workspaceStore'

/**
 * The effective switch for one chat in a workspace: its machine's word for
 * another machine's chat (`paired`, null where that machine does not say),
 * which has no record here (it is opened by its address); else the
 * workspace's own choice, else the default. Off for a
 * chat that is not Claude's or a workspace that is settled, which Auto compact
 * passes over.
 */
export function chatCompactsByItself(
  workspace: Pick<Workspace, 'autoCompactEnabled' | 'settledAt' | 'projectId'> | null | undefined,
  providerId: string | null | undefined,
  enabledByDefault: boolean,
  paired?: CompactsByItself | null,
): CompactsByItself {
  if (cliForConversationProvider(providerId) !== 'claude-code') return false
  if (!workspace) return paired ?? false
  if (isSettledWorkspace(workspace)) return false
  if (workspace.projectId) return 'project'
  return workspace.autoCompactEnabled ?? enabledByDefault
}

/**
 * The switch each other machine's chat opened here reads over there, by the
 * layer it is open in (its record here, else its view), as the sidebar last
 * read the machines' lists. The
 * sidebar is what reads them, so it publishes them here for the tab and the
 * chat view; a window with no sidebar reading them knows none, and its marks
 * stay the plain warning they were.
 */
type PairedAutoCompactStore = {
  byWorkspace: ReadonlyMap<WorkspaceId, CompactsByItself>
  publish: (byWorkspace: ReadonlyMap<WorkspaceId, CompactsByItself>) => void
}

export const usePairedAutoCompactStore = create<PairedAutoCompactStore>()((set, get) => ({
  byWorkspace: new Map(),
  publish: (byWorkspace) => {
    const current = get().byWorkspace
    const same = current.size === byWorkspace.size && [...byWorkspace].every(([id, on]) => current.get(id) === on)
    if (!same) set({ byWorkspace })
  },
}))

/** `chatCompactsByItself` for a chat in this window, kept current as its record, the default or its machine moves. */
export function useChatCompactsByItself(
  workspaceId: WorkspaceId | null | undefined,
  providerId: string | null | undefined,
): CompactsByItself {
  const paired = usePairedAutoCompactStore((s) => (workspaceId ? s.byWorkspace.get(workspaceId) : undefined))
  // A plain value out of the store, so a write to the record that moves nothing
  // this reads re-renders nothing.
  return useWorkspaceStore((s) =>
    chatCompactsByItself(
      workspaceId ? s.workspaces.find((candidate) => candidate.id === workspaceId) : undefined,
      providerId,
      s.appSettings.autoCompactChats,
      paired,
    ),
  )
}
