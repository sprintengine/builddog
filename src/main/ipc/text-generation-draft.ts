import path from 'node:path'

/**
 * Drafts in flight, by the id the window gave each. A second draft under the
 * same id stops the first; `cancel` stops one by id, which is how closing a
 * dialog or pressing stop ends its CLI rather than leaving it to run to its
 * deadline for an answer nobody will read.
 */
export function createDraftRuns() {
  const runs = new Map<string, AbortController>()
  return {
    async run<T>(draftId: string | null, work: (signal: AbortSignal) => Promise<T>): Promise<T> {
      const controller = new AbortController()
      if (draftId) {
        runs.get(draftId)?.abort()
        runs.set(draftId, controller)
      }
      try {
        return await work(controller.signal)
      } finally {
        if (draftId && runs.get(draftId) === controller) runs.delete(draftId)
      }
    },
    cancel(draftId: unknown): void {
      if (typeof draftId !== 'string') return
      runs.get(draftId)?.abort()
      runs.delete(draftId)
    },
  }
}

/** An absolute folder, or nothing: a relative one would resolve against main's own. */
export function folderOf(value: unknown): string | null {
  if (typeof value !== 'string' || !value || value.length > 4096 || value.includes('\0')) return null
  return path.isAbsolute(value) ? value : null
}
