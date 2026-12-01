import { isWslHostId } from '../../../../../shared/execution-host'
import type { Workspace } from '../../../../../shared/workspace'

/**
 * Whether a chat's own "+" offers a chat agent: in a standard chat (a module's
 * keeps its agents terminal and MCP-owned), and not in a chat of this
 * computer whose terminals run in a WSL distribution, whose chat agents are
 * that distribution's to run (a New chat there starts one). None open: New
 * chat's own surface, which offers one.
 */
export function chatAgentsOfferedIn(workspace: Pick<Workspace, 'mode' | 'hostId'> | null | undefined): boolean {
  if (!workspace) return true
  return workspace.mode === 'standard' && !isWslHostId(workspace.hostId) // chat-locality-allow: no chat agent joins a WSL terminal chat
}
