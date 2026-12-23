import { parseEnvironmentRoute } from '../../../../packages/studio-protocol/src/environment'
import type { ContainerUnpushed } from '../../../shared/containers'
import type { EnvironmentEntry } from '../../../shared/environments'
import { currentEnvironments } from '../hooks/useEnvironments'
import { useEffect } from 'react'
import { holdEnvironmentStudio } from './environmentStudio'
import { wakeResidentsAt } from './residents'
import { isWindowVisible } from '../utils/windowActivity'
import { copy } from '../../../shared/copy'

// A chat's own container, as this window meets it (docs/design/container-chats.md):
// stopped while its chat rests, so nothing in the background starts it, and
// started again when the chat is used. A message sent to the chat is that
// use: the send waits while the container starts, and the chat's tray says
// that it is starting meanwhile (`useEnvironmentReach`).

type StartApi = { containerStart?: (id: string) => Promise<{ ok: true } | { ok: false; message: string }> }

/** How long a started container's server has to answer this window. */
const OPEN_WAIT_MS = 90_000

/** The chat's container a route reaches, as the environment list holds it; null for any other route. */
export function chatContainerOfRoute(
  route: string,
  environments: readonly EnvironmentEntry[] = currentEnvironments(),
): { machine: string; stopped: boolean; residents?: true } | null {
  const parsed = parseEnvironmentRoute(route)
  if (parsed?.kind !== 'ssh') return null
  const entry = environments.find((each) =>
    each.routes.some((known) => known.kind === 'ssh' && known.machine === parsed.machine),
  )
  return entry?.chatContainer ? { machine: parsed.machine, ...entry.chatContainer } : null
}

/**
 * Ready the environment a chat runs in for a message: a chat's container
 * that is stopped is started, and this window's connection to it is opened
 * (or made to try again at once). It resolves only once that connection is
 * open, so a message never goes before the window can send it. Rejects in
 * words when the container did not start or did not answer. Nothing for any
 * other environment.
 */
export async function readyEnvironmentForSend(
  route: string,
  api: StartApi = (typeof window !== 'undefined' ? window.api : {}) as StartApi,
  environments: readonly EnvironmentEntry[] = currentEnvironments(),
): Promise<void> {
  // The long-lived agents' computer is woken by the desktop that keeps them.
  if (await wakeResidentsAt(route)) return openedEnvironment(route)
  const container = chatContainerOfRoute(route, environments)
  if (!container?.stopped || typeof api.containerStart !== 'function') return
  const started = await api.containerStart(container.machine)
  if (!started.ok) throw new Error(started.message)
  if (typeof window !== 'undefined' && window.api) await openedEnvironment(route)
}

type InstallApi = {
  containerInstallAgent?: (id: string, cli: string) => Promise<{ ok: true } | { ok: false; message: string }>
}

/**
 * Give the chat's container an agent on another CLI, for a second agent that
 * the person started in the chat: main installs it in the place's agent cache
 * when the cache lacks it, which the running container sees at once. Null for
 * a route that is no chat's container of this desktop, which has no such cache.
 */
export async function installAgentInChatContainer(
  route: string,
  cli: string,
  api: InstallApi = (typeof window !== 'undefined' ? window.api : {}) as InstallApi,
  environments: readonly EnvironmentEntry[] = currentEnvironments(),
): Promise<{ ok: true } | { ok: false; message: string } | null> {
  const container = chatContainerOfRoute(route, environments)
  if (!container || typeof api.containerInstallAgent !== 'function') return null
  return api.containerInstallAgent(container.machine, cli).catch((error: unknown) => ({
    ok: false as const,
    message: error instanceof Error ? error.message : String(error),
  }))
}

/** Open this window's connection to a route, or have it try again now, and wait until it is open. */
async function openedEnvironment(route: string): Promise<void> {
  const hold = holdEnvironmentStudio({ route, name: route })
  let timer: ReturnType<typeof setTimeout> | null = null
  try {
    const opened = (async () => {
      const client = await hold.client
      if (client.state === 'open') return
      await new Promise<void>((resolve) => {
        const off = hold.onState((state) => {
          if (state !== 'open') return
          off()
          resolve()
        })
        client.wake()
        if (client.state === 'open') {
          off()
          resolve()
        }
      })
    })()
    const late = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error(copy.studio.chatContainers.theContainerDidNotAnswer)), OPEN_WAIT_MS)
    })
    await Promise.race([opened, late])
  } finally {
    if (timer) clearTimeout(timer)
    hold.release()
  }
}

/**
 * While a chat is open in this window, tell main every minute, so that its
 * own container is not stopped as unused under the person reading it. Main
 * ignores it for any other machine, and for a container that is stopped.
 */
export function useChatContainerInUse(route: string | null, view?: { readonly current: HTMLElement | null }): void {
  useEffect(() => {
    if (!route || typeof window === 'undefined') return
    const api = window.api as { containerInUse?: (id: string) => Promise<void> } | undefined
    if (typeof api?.containerInUse !== 'function') return
    const report = () => {
      const container = chatContainerOfRoute(route)
      // Not while New chat covers it: the chat under it is inert.
      const covered = view?.current?.closest('[inert]') != null
      if (container && !container.stopped && isWindowVisible() && !covered)
        void api.containerInUse!(container.machine).catch(() => undefined)
    }
    report()
    const timer = setInterval(report, 60_000)
    return () => clearInterval(timer)
  }, [route, view])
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
  // The long-lived agents' container is no one chat's, so it never goes with a chat.
  if (container?.residents) return null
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
