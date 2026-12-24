import type { AgentMcpServerStatus } from '../../shared/skills'

// How long, and how often, a server's state is read again after a sign-in.
const WATCH_MS = 5 * 60_000
const POLL_MS = 3_000

/**
 * Settles once an MCP server the person is signing in to no longer asks for
 * it. The sign-in finishes in the browser, so the server's state is read again
 * every few seconds (`readStatus`, which also publishes it for the picker),
 * for as long as a person takes, or until the agent's process ends.
 */
export function watchMcpSignIn(
  isLive: () => boolean,
  readStatus: () => Promise<AgentMcpServerStatus | undefined>,
  now: () => number = Date.now,
): Promise<void> {
  const until = now() + WATCH_MS
  return new Promise((resolve) => {
    const check = async () => {
      if (!isLive() || now() > until) return
      const status = await readStatus()
      if (status && status !== 'needs-auth' && status !== 'pending') resolve()
      else checkLater()
    }
    const checkLater = () => void setTimeout(() => void check(), POLL_MS).unref?.()
    checkLater()
  })
}
