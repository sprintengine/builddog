import { inBuilddogContainer } from '../platform/agent-config-dirs'

// Where a BuildDog server runs, for the words that its agents' tools say
// about it: `machine.list` on a server that reaches no other machine, and the
// `extension.*` tools that put an extension on this server.
//
// It is read from what the desktop told the server, not guessed. The desktop
// starts a WSL distribution's server with the distribution in its envelope,
// and an SSH machine's server detached (bootstrap/headless.ts). A chat's own
// container is an SSH machine to that code, so it is told apart by the
// variables that the desktop starts every container with (`CHAT_LOGINS_ENV`,
// and `LOGINS_ENV` in an older one, read by `inBuilddogContainer`).

export type ServerPlace =
  /** The desktop app's own server. */
  | { kind: 'desktop'; machine: string }
  /** The server inside a WSL distribution, which the Windows desktop starts and reaches. */
  | { kind: 'wsl'; machine: string; distro: string }
  /** An SSH machine's server, which a desktop reaches over SSH. */
  | { kind: 'ssh'; machine: string }
  /** The server in a chat's own container, which the desktop that made the container reaches. */
  | { kind: 'container'; machine: string }
  /** A server started on its own, which no desktop said that it reaches. */
  | { kind: 'standalone'; machine: string }

/**
 * Where a server that is not the desktop's own runs. `machine` is its name
 * as the installed list names it (`extension.installed`).
 */
export function serverPlaceOf(input: {
  hostKind?: 'local' | 'wsl' | 'ssh'
  machine: string
  wslDistro?: string
  env: Readonly<Record<string, string | undefined>>
}): ServerPlace {
  const { machine } = input
  if (input.hostKind === 'wsl' && input.wslDistro) return { kind: 'wsl', machine, distro: input.wslDistro }
  if (input.hostKind === 'ssh')
    return inBuilddogContainer(input.env) ? { kind: 'container', machine } : { kind: 'ssh', machine }
  return { kind: 'standalone', machine }
}
