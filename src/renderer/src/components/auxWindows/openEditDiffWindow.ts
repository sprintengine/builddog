import type { ConversationKey } from '../../../../shared/conversation-runtime'
import { sideBySideBounds } from './auxWindowPlacement'

/**
 * One edit of a tool call, to show in the diff window: the chat's tool call,
 * which edit of it, and the file that it edits. A chat that runs on another
 * machine is read from that machine, by the route that this window reaches it
 * by and the ids that it has there.
 */
export type EditDiffRequest = {
  key: ConversationKey
  toolUseId: string
  editIndex: number
  path: string
  far?: { route: string; name: string; workspaceId: string; agentId: string }
}

const text = (value: unknown): value is string => typeof value === 'string'

export function parseEditDiffRequest(raw: string): EditDiffRequest | null {
  try {
    const value = JSON.parse(raw) as Partial<EditDiffRequest> | null
    const far = value?.far
    return value &&
      text(value.key?.workspaceRoot) &&
      text(value.key.workspaceId) &&
      text(value.key.agentId) &&
      text(value.toolUseId) &&
      Number.isSafeInteger(value.editIndex) &&
      (value.editIndex ?? -1) >= 0 &&
      text(value.path) &&
      (far === undefined || (text(far.route) && text(far.name) && text(far.workspaceId) && text(far.agentId)))
      ? (value as EditDiffRequest)
      : null
  } catch {
    return null
  }
}

/** Open the diff window on one edit of a tool call. */
export async function openEditDiffWindow(request: EditDiffRequest): Promise<void> {
  await window.api.openAuxWindow({
    kind: 'diff',
    singletonKey: 'conversation-diff',
    params: { editDiff: JSON.stringify(request) },
    bounds: sideBySideBounds(),
  })
}
