import { parseEnvironmentRoute } from '../../../../packages/studio-protocol/src/environment'
import type { EnvironmentEntry } from '../../../shared/environments'
import { currentEnvironments } from '../hooks/useEnvironments'
import { wakeEnvironmentStudio } from './environmentStudio'

// A chat's own container, as this window meets it (docs/design/container-chats.md):
// stopped while its chat rests, so nothing in the background starts it, and
// started again when the chat is used. A message sent to the chat is that
// use: the send waits while the container starts, and the chat's tray says
// that it is starting meanwhile (`useEnvironmentReach`).

type StartApi = { containerStart?: (id: string) => Promise<{ ok: true } | { ok: false; message: string }> }

/** The chat's container a route reaches, as the environment list holds it; null for any other route. */
export function chatContainerOfRoute(
  route: string,
  environments: readonly EnvironmentEntry[] = currentEnvironments(),
): { machine: string; stopped: boolean } | null {
  const parsed = parseEnvironmentRoute(route)
  if (parsed?.kind !== 'ssh') return null
  const entry = environments.find((each) =>
    each.routes.some((known) => known.kind === 'ssh' && known.machine === parsed.machine),
  )
  return entry?.chatContainer ? { machine: parsed.machine, stopped: entry.chatContainer.stopped } : null
}

/**
 * Ready the environment a chat runs in for a message: a chat's container
 * that is stopped is started, and this window's connection to it tries again
 * at once. Rejects in words when it did not start. Nothing for any other.
 */
export async function readyEnvironmentForSend(
  route: string,
  api: StartApi = (typeof window !== 'undefined' ? window.api : {}) as StartApi,
  environments: readonly EnvironmentEntry[] = currentEnvironments(),
): Promise<void> {
  const container = chatContainerOfRoute(route, environments)
  if (!container?.stopped || typeof api.containerStart !== 'function') return
  const started = await api.containerStart(container.machine)
  if (!started.ok) throw new Error(started.message)
  if (typeof window !== 'undefined' && window.api) wakeEnvironmentStudio(route)
}
