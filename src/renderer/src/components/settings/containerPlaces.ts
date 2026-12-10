import type { DockerStatus } from '../../../../shared/containers'
import { copy } from '../../../../shared/copy'

// Setting up a place (docs/design/container-chats.md): this computer, or an
// SSH machine that is set up, says in one line whether it can make
// containers, and is offered the one next thing that BuildDog can honestly
// help with. Nothing is installed or started unless the person presses it.

/** How a place stands: Docker answers, something is installed but not running, nothing is installed, or it could not be asked. */
export type PlaceState = 'ready' | 'not-running' | 'missing' | 'unreachable'

/**
 * The one next thing offered at a place, or null for nothing:
 * - `start`: Colima is installed and stopped, and BuildDog starts it.
 * - `install`: this Mac has Homebrew and no Docker, and Homebrew installs Colima and Docker's command.
 * - `link`: this Mac has no Homebrew either, so the installer's page is linked.
 * - `command`: a Linux machine with no Docker is shown the command that installs it, which asks for administrator rights.
 */
export type PlaceOffer =
  { kind: 'start' } | { kind: 'install' } | { kind: 'link'; url: string } | { kind: 'command'; command: string } | null

// not-copy: the page of Docker's own installers, opened in the browser.
export const DOCKER_INSTALL_URL = 'https://docs.docker.com/get-started/get-docker/'
// not-copy: Docker's own install script for Linux, shown for a person to run; BuildDog never runs it.
export const DOCKER_LINUX_INSTALL = 'curl -fsSL https://get.docker.com | sh'

export function placeState(status: DockerStatus): PlaceState {
  if (status.state === 'stopped') return 'not-running'
  return status.state
}

/** What a place is offered for how it stands. `local` is this computer, where Homebrew can be run. */
export function placeOffer(status: DockerStatus, local: boolean): PlaceOffer {
  if (status.state === 'stopped' && status.canStart === 'colima') return { kind: 'start' }
  if (status.state !== 'missing') return null
  if (status.os === 'Linux') return { kind: 'command', command: DOCKER_LINUX_INSTALL }
  if (local && status.os === 'Darwin')
    return status.homebrew ? { kind: 'install' } : { kind: 'link', url: DOCKER_INSTALL_URL }
  return null
}

/** The place's one line: whether it can make containers, in words. */
export function placeLine(status: DockerStatus): string {
  const words = copy.settings.containerPlaces
  switch (status.state) {
    case 'ready':
      return words.ready(
        status.version ?? '',
        status.context === 'colima' || status.context?.startsWith('colima-') === true,
      )
    case 'stopped':
      return words.colimaStopped
    case 'not-running':
      return words.notRunning
    case 'missing':
      return words.missing
    default:
      return words.unreachable
  }
}
