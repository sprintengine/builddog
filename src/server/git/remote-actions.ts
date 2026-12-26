import type { GitActionStop } from '../../main/git-branch-actions'

/**
 * The pushes, fetches and pulls under way, by the id that the client gave
 * each, so that the person who started one can stop it (`git.stopAction`).
 */
export function createRemoteActions() {
  const running = new Map<string, { controller: AbortController; stop: GitActionStop }>()
  return {
    async run<T>(actionId: string | undefined, work: (stop: GitActionStop) => Promise<T>): Promise<T> {
      const controller = new AbortController()
      const stop: GitActionStop = { signal: controller.signal, writingFiles: false }
      const entry = { controller, stop }
      if (actionId) running.set(actionId, entry)
      try {
        return await work(stop)
      } finally {
        if (actionId && running.get(actionId) === entry) running.delete(actionId)
      }
    },
    /** Whether the action is being stopped; false when it has ended or is past the point where it may be. */
    stop(actionId: string): boolean {
      const entry = running.get(actionId)
      if (!entry || entry.stop.writingFiles) return false
      entry.controller.abort()
      return true
    },
  }
}
