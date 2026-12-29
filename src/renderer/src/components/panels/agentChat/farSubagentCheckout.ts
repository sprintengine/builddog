import { useEffect, useState } from 'react'

import { STUDIO_CONVERSATIONS_CAPABILITY } from '../../../../../../packages/studio-protocol/src/handshake'
import type { ConversationChangesDiff } from '../../../../../../packages/conversation-protocol/src/checkoutChanges'
import type { ChangedFileCounts } from '../../../../../shared/electron-api'
import type { EnvironmentTarget } from '../../../studio/environmentStudio'
import { withEnvironmentStudio } from '../../../studio/environmentStudio'
import type { ConversationTransport } from './conversationTransport'

// Where a sub-agent on a paired machine works, and what it changed there. A
// machine's list of chats says both of a chat, and names no sub-agent, so they
// are read as the sub-agent's Diff tab reads them: off its own checkout, over
// there, each time that machine says it moved (`conversation-changes`).

export type FarCheckout = { branch: string | null; worktree: boolean; files: ChangedFileCounts | null }

/** A step's files as a chat's row counts them: a renamed file is one that changed. */
export function countsOfStep(files: ConversationChangesDiff['files']): ChangedFileCounts {
  const counts: ChangedFileCounts = { added: 0, updated: 0, removed: 0 }
  for (const { status } of files) counts[status === 'new' ? 'added' : status === 'deleted' ? 'removed' : 'updated'] += 1
  return counts
}

/** The sub-agent's checkout as its machine last said it stands; null before it has, and with no `key`. */
export function useFarSubagentCheckout(
  target: EnvironmentTarget,
  followPush: ConversationTransport['services']['followPush'],
  key: { workspaceId: string; agentId: string } | null,
): FarCheckout | null {
  const [checkout, setCheckout] = useState<FarCheckout | null>(null)
  useEffect(() => {
    setCheckout(null)
    if (!key || !followPush) return
    let newest = ''
    const stop = followPush({
      topic: 'conversation.changes',
      params: { key },
      capability: STUDIO_CONVERSATIONS_CAPABILITY,
      onPayload: ({ changes, revision }) => {
        if (revision === newest) return
        newest = revision
        if (!changes) return setCheckout(null)
        const { branch, scope, baseOid } = changes
        setCheckout((was) => ({ branch, worktree: scope === 'worktree', files: was?.files ?? null }))
        const selection = { kind: baseOid ? ('span' as const) : ('uncommitted' as const) }
        void withEnvironmentStudio(target, (client) =>
          client.request('conversation.changesDiff', { key, selection }),
        ).then(
          ({ files }) => {
            if (newest === revision) setCheckout((was) => was && { ...was, files: countsOfStep(files) })
          },
          // It says so again when the checkout moves; until then the row keeps what it said.
          () => undefined,
        )
      },
    })
    return () => {
      newest = ''
      stop()
    }
  }, [target, followPush, key])
  return checkout
}
