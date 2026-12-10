import { parseEnvironmentRoute } from '../../../../packages/studio-protocol/src/environment'
import type { ContainerUnpushed } from '../../../shared/containers'
import type { EnvironmentEntry } from '../../../shared/environments'
import { currentEnvironments } from '../hooks/useEnvironments'
import { wakeEnvironmentStudio } from './environmentStudio'
import { copy } from '../../../shared/copy'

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

type DeleteApi = {
  containerUnpushed?: (id: string) => Promise<ContainerUnpushed>
  sshEnvironmentForget?: (id: string) => Promise<{ ok: true } | { ok: false; message: string }>
}

const windowApi = (): DeleteApi => (typeof window !== 'undefined' ? (window.api as DeleteApi) : {})

/**
 * What deleting a chat whose container it owns would lose, before it is
 * asked: what exists only in that container (commits that no remote has,
 * uncommitted changes, stashes), or why it could not be looked at. Null for a
 * chat that owns no container. A container that was stopped is stopped again
 * once it has been looked in.
 */
export async function chatContainerWorkOf(
  route: string,
  api: DeleteApi = windowApi(),
  environments: readonly EnvironmentEntry[] = currentEnvironments(),
): Promise<{ machine: string; work: ContainerUnpushed } | null> {
  const container = chatContainerOfRoute(route, environments)
  if (!container || typeof api.containerUnpushed !== 'function') return null
  const work = await api.containerUnpushed(container.machine).catch((error: unknown): ContainerUnpushed => ({
    ok: false,
    message: error instanceof Error ? error.message : String(error),
  }))
  return { machine: container.machine, work }
}

/**
 * Remove a chat's container with the chat: the container and its home
 * volume, which hold the chat's history, go, and with its record the chat
 * leaves every window. The place's logins volume and repository cache stay.
 */
export async function removeChatContainer(
  machine: string,
  api: DeleteApi = windowApi(),
): Promise<{ ok: true } | { ok: false; message: string }> {
  if (typeof api.sshEnvironmentForget !== 'function')
    return { ok: false, message: copy.studio.chatContainers.containersAreOff }
  return api.sshEnvironmentForget(machine)
}
