import type { ReactNode } from 'react'

import { copy } from '../../../../shared/copy'
import { reportDone } from '../../utils/reportFailure'
import { confirmAction } from './confirmAction'

const words = copy.actions

/**
 * Taking back access: a machine, an MCP client, an app or a browser. One
 * question for all of them, which names who loses it and what they lose, and a
 * word when it is done, because the row that said so is gone by then.
 */
export async function confirmRevoke({
  name,
  body,
  act,
  after,
}: {
  name: string
  body: ReactNode
  act: () => Promise<unknown>
  /** What else to know once it is done. */
  after?: string
}): Promise<boolean> {
  const did = await confirmAction({
    title: words.revokeTitle(name),
    body,
    confirmLabel: words.revoke,
    pendingLabel: words.revoking,
    failed: words.couldNotRevoke(name),
    act,
  })
  if (did) reportDone(words.revoked(name), after)
  return did
}
