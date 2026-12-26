import type { StudioClient } from '../../../packages/client-runtime/src/public'
import type { ResidentComputer, ResidentComputerCheck } from '../../../packages/studio-protocol/src/public'
import { copy } from '../../shared/copy'
import { errorMessage } from '../../shared/errors'
import {
  SERVER_EVENTS,
  SHELL_METHODS,
  type ResidentsComputerTold,
  type ResidentsWakeAnswer,
} from '../desktop/server-methods'
import type { ShellEnvironmentClients } from '../desktop/shell-environment-clients'
import type { ResidentsComputerPort } from './computer-port'

// The long-lived agents' container as the desktop's server uses it, over the
// shell, which holds Docker (main/environments/container/residents-computer.ts).
// The shell says how it stands and wakes, stops and deletes it. What the agents
// do in it goes over this process's own owner connection to the server there.

/** Longer than building the image and installing the agents' CLI may each take. */
const LONG_MS = 75 * 60_000

const NOTHING_YET: ResidentComputer = { state: 'none', steps: [], problem: null }

export type ShellComputerPortDeps = {
  rpc: {
    call<T>(method: string, params: unknown, options?: { timeoutMs?: number }): Promise<T>
    on(event: string, listener: (payload: unknown) => void): unknown
  }
  /** This process's owner clients of the shell's machines. */
  environments: Pick<ShellEnvironmentClients, 'owner' | 'onConnected'>
  log?(message: string): void
}

export type ShellComputerPort = ResidentsComputerPort & {
  /** Start it for a paired device that opened one of its chats, as `ContainerRelayDeps.start` is asked. */
  startForDevice(): Promise<{ ok: true } | { ok: false; message: string }>
}

export function createShellComputerPort(deps: ShellComputerPortDeps): ShellComputerPort {
  const words = copy.server.shellComputerPort
  const listeners = new Set<(computer: ResidentComputer) => void>()
  let told: ResidentsComputerTold = { computer: NOTHING_YET, machine: null }
  let client: StudioClient | null = null

  const say = (): void => {
    for (const listener of [...listeners]) listener(told.computer)
  }

  function hear(next: ResidentsComputerTold): void {
    if (JSON.stringify(next) === JSON.stringify(told)) return
    const machineBefore = told.machine
    told = next
    if (next.machine !== machineBefore) client = null
    // Already up when this process started, or connected before the shell named the machine.
    if (next.computer.state === 'running' && !client) void follow()
    say()
  }

  /** Take the connection to the server there as it stands now, and say so when it is a new one. */
  async function follow(): Promise<StudioClient | null> {
    const { machine } = told
    if (!machine) return null
    try {
      const { client: opened } = await deps.environments.owner(`ssh:${machine}`, { running: true })
      if (told.machine !== machine || opened.state === 'closed') return null
      if (opened === client) return client
      client = opened
      const ended = (): void => {
        if (client !== opened) return
        client = null
        say()
      }
      opened.closed.then(ended, ended)
      say()
      return opened
    } catch (error) {
      deps.log?.(`The agents' computer was not reached: ${errorMessage(error)}`)
      return null
    }
  }

  deps.rpc.on(SERVER_EVENTS.residentsComputer, (payload) => {
    const next = readTold(payload)
    if (next) hear(next)
  })
  deps.environments.onConnected((route) => {
    if (told.machine && route === `ssh:${told.machine}`) void follow()
  })
  // The shell tells a server that has just started too, but maybe before this listened.
  deps.rpc.call<unknown>(SHELL_METHODS.residentsState, {}).then(
    (payload) => {
      const next = readTold(payload)
      if (next) hear(next)
    },
    (error: unknown) => deps.log?.(`The agents' computer could not be asked for: ${errorMessage(error)}`),
  )

  const ask = <T>(method: string): Promise<T | { ok: false; message: string }> =>
    deps.rpc
      .call<T>(method, {}, { timeoutMs: LONG_MS })
      .catch((error: unknown) => ({ ok: false as const, message: words.notAsked(errorMessage(error)) }))

  async function wake(): ReturnType<ResidentsComputerPort['wake']> {
    const woken = await ask<ResidentsWakeAnswer>(SHELL_METHODS.residentsEnsure)
    if (!woken.ok) return woken
    if (told.machine !== woken.machine) hear({ ...told, machine: woken.machine })
    // Answered only once `client()` has the connection, which the caller uses next.
    return (await follow())
      ? { ok: true, environmentId: woken.environmentId }
      : { ok: false, message: words.notReached }
  }

  return {
    state: () => told.computer,
    onChanged(listener) {
      listeners.add(listener)
      return () => void listeners.delete(listener)
    },
    wake,
    check: () => deps.rpc.call<ResidentComputerCheck>(SHELL_METHODS.residentsCheck, {}),
    async stop() {
      const stopped = await ask<{ ok: true }>(SHELL_METHODS.residentsStop)
      if (!stopped.ok) throw new Error(stopped.message)
    },
    delete: () => ask<{ ok: true }>(SHELL_METHODS.residentsRemove),
    client: () => (client && client.state !== 'closed' ? client : null),
    async startForDevice() {
      const woken = await wake()
      return woken.ok ? { ok: true } : woken
    },
  }
}

const STATES: readonly ResidentComputer['state'][] = ['none', 'making', 'stopped', 'starting', 'running', 'failed']

/** What the shell told, read back; null for anything else. */
function readTold(payload: unknown): ResidentsComputerTold | null {
  const { computer, machine } = (payload ?? {}) as { computer?: Partial<ResidentComputer>; machine?: unknown }
  const state = STATES.find((each) => each === computer?.state)
  if (!computer || !state) return null
  return {
    computer: {
      state,
      steps: Array.isArray(computer.steps) ? computer.steps.filter((step) => typeof step === 'string') : [],
      problem: typeof computer.problem === 'string' ? computer.problem : null,
    },
    machine: typeof machine === 'string' && /^[A-Za-z0-9_-]{1,64}$/u.test(machine) ? machine : null,
  }
}
