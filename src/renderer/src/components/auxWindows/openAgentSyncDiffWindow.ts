import type { AgentSyncTarget } from '../../studio/agentSync'
import { readAuxWindowBounds } from './auxWindowPlacement'

/** Open the diff window on an agent instructions update: this machine's file beside the one a paired machine has. */
export async function openAgentSyncDiffWindow(target: AgentSyncTarget): Promise<void> {
  await window.api.openAuxWindow({
    kind: 'diff',
    singletonKey: 'agent-sync-diff',
    params: { agentSync: JSON.stringify(target) },
    bounds: readAuxWindowBounds('diff'),
  })
}
