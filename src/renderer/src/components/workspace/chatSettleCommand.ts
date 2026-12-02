import type { Workspace } from '../../../../shared/workspace'
import { isSettledWorkspace } from '../../utils/workspaceSettle'

// What `chat.settle` does to the chat on screen, the same toggle as Settle in
// the row's menu: a settled chat comes back; one whose agents are working is
// left alone, because settling ends their processes and whatever they were
// doing with them; any other chat settles here. (Another machine's chat has
// no record here, and is settled there by its row.)
export type ChatSettleStep = 'restore' | 'busy' | 'settle'

export function chatSettleStep(workspace: Pick<Workspace, 'settledAt'>, working: boolean): ChatSettleStep {
  if (isSettledWorkspace(workspace)) return 'restore'
  if (working) return 'busy'
  return 'settle'
}
