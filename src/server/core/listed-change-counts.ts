import { conversationChangesOf } from '../../main/automation/tailnet/tailnet-conversation-machine'
import { CHECKOUT_SUMMARY_HOLD_MS, type CheckoutSummaryShare } from '../../main/workspace-change-summary'
import type { WorkspaceChangeSummary } from '../../shared/ipc/git'

// The change counts on a list of chats. A list answers at once with the last
// counts that are known, from the reading that the sidebar's lines share
// (workspace-change-summary.ts), and the ones that went stale are read behind
// it. When a count then turns out to have moved, the clients are told that the
// list reads differently, once for each round of reads.
//
// That push makes every client ask for the list again, and that list must not
// start the next round, or the reads would keep themselves going for as long as
// any agent works. So after a push, a count that is only old is left alone for
// as long as a reading is held, or until something else moves the list
// (`listMoved`). A checkout that git says has moved is always read.

export type ListedChangeCounts = {
  /**
   * The last counts known of a checkout, or null when there are none. It never
   * waits for a reading; a stale one is noted for `readBehind`.
   */
  known(checkoutPath: string): Promise<WorkspaceChangeSummary | null>
  /** Read what the list just answered found stale, after it. */
  readBehind(): void
  /** The list moved for a reason other than its counts. */
  listMoved(): void
  /** Hear that a count on the list moved. */
  onMoved(listener: () => void): () => void
}

export function createListedChangeCounts(deps: {
  lastKnown: CheckoutSummaryShare['lastKnown']
  read: CheckoutSummaryShare['read']
  /** The branch a folder is on now, from its HEAD file; null when git cannot answer. */
  resolve: (cwd: string) => Promise<{ branch: string | null } | null>
  now?: () => number
}): ListedChangeCounts {
  const now = deps.now ?? Date.now
  const listeners = new Set<() => void>()
  // What the list said of each checkout that is to be read, by its path.
  let stale = new Map<string, string>()
  const reading = new Set<string>()
  let running = false
  let quietUntil = 0

  const said = (summary: WorkspaceChangeSummary | null): string =>
    JSON.stringify(summary && conversationChangesOf(summary))

  // The share runs a few reads at a time, whoever asks.
  const readRound = async (round: Map<string, string>): Promise<boolean> => {
    const moved = await Promise.all(
      [...round].map(async ([path, listed]) => {
        reading.add(path)
        try {
          return said(await deps.read(path)) !== listed
        } catch {
          // The counts that were listed stand, and the next list asks again.
          return false
        } finally {
          reading.delete(path)
        }
      }),
    )
    return moved.includes(true)
  }

  return {
    async known(checkoutPath) {
      const { summary, standing } = deps.lastKnown(checkoutPath)
      if (standing === 'held') return summary
      // A pooled worktree goes from chat to chat. Counts of the branch that it
      // was on before are another chat's, so they are not known for this one.
      const at = summary && (await deps.resolve(checkoutPath).catch(() => null))
      const known = at && at.branch !== summary.branch ? null : summary
      const waits = standing === 'old' && known === summary && now() < quietUntil
      if (!waits && !reading.has(checkoutPath)) stale.set(checkoutPath, said(known))
      return known
    },
    readBehind() {
      if (running || stale.size === 0) return
      running = true
      void (async () => {
        while (stale.size > 0) {
          const round = stale
          stale = new Map()
          if (!(await readRound(round))) continue
          quietUntil = now() + CHECKOUT_SUMMARY_HOLD_MS
          for (const listener of [...listeners]) listener()
        }
      })().finally(() => {
        running = false
      })
    },
    listMoved() {
      quietUntil = 0
    },
    onMoved(listener) {
      listeners.add(listener)
      return () => void listeners.delete(listener)
    },
  }
}
