import type { StudioClient } from '../../../packages/client-runtime/src/public'
import type { EnvironmentClients } from '../../shared/environment-clients'
import { errorMessage } from '../../shared/errors'

// The connections that a project's threads on other machines are followed on
// (`elsewhere-threads.ts`), one for each machine that has a thread, with
// nobody's window open. They are this computer's own clients of those machines
// (`EnvironmentClients`), as every other call from here uses them.
//
// A machine is named by its environment id alone, and its route is looked up
// each time that it is connected to: one that was paired again has another
// route and is the same machine. While one is away it is tried again, less and
// less often, and at once when something else here hears that it is back.

export type MachineRefusal = { ok: false; code: string; message: string }
export type MachineUp = { route: string; name: string; client: StudioClient }

export type ElsewhereMachinesDeps = {
  clients: EnvironmentClients
  /** The route to a machine as this computer reaches it now. */
  place(environmentId: string): Promise<{ ok: true; route: string } | MachineRefusal>
  /** Start a chat's container that rests; nothing for any other machine. */
  wake(route: string): Promise<{ ok: true } | MachineRefusal>
  /** A machine that was connected, or was lost. */
  changed(environmentId: string): void
  /** The wait before the second try, which doubles up to `RETRY_MAX_MS`. */
  retryMs?: number
}

const RETRY_MS = 5_000
const RETRY_MAX_MS = 5 * 60_000

type Machine = {
  up: MachineUp | null
  connecting: Promise<({ ok: true } & MachineUp) | MachineRefusal> | null
  /** Tried, and not there: why. Null while it is there, or was not tried. */
  failed: MachineRefusal | null
  tries: number
  retry: ReturnType<typeof setTimeout> | null
  /** Keeps a paired machine's connection open while it is followed. */
  hold: { route: string; release: () => void } | null
}

export type ElsewhereMachines = ReturnType<typeof createElsewhereMachines>

export function createElsewhereMachines(deps: ElsewhereMachinesDeps) {
  const machines = new Map<string, Machine>()
  /** The ones to stay connected to, and whether one that rests is started for it. */
  let kept: ReadonlyMap<string, { wake: boolean }> = new Map()
  let closed = false

  const of = (environmentId: string): Machine => {
    const known = machines.get(environmentId)
    if (known) return known
    const made: Machine = { up: null, connecting: null, failed: null, tries: 0, retry: null, hold: null }
    machines.set(environmentId, made)
    return made
  }

  const letGo = (machine: Machine): void => {
    if (machine.retry) clearTimeout(machine.retry)
    machine.retry = null
    machine.hold?.release()
    machine.hold = null
  }

  const again = (environmentId: string, machine: Machine): void => {
    if (closed || machine.retry || !kept.has(environmentId)) return
    const wait = Math.min((deps.retryMs ?? RETRY_MS) * 2 ** machine.tries, RETRY_MAX_MS)
    machine.tries += 1
    machine.retry = setTimeout(() => {
      machine.retry = null
      void connect(environmentId)
    }, wait)
    machine.retry.unref?.()
  }

  const lost = (environmentId: string, machine: Machine, was: MachineUp): void => {
    if (machine.up !== was) return
    machine.up = null
    machine.failed = { ok: false, code: 'unavailable', message: was.name }
    deps.changed(environmentId)
    again(environmentId, machine)
  }

  const holdOpen = (environmentId: string, machine: Machine, route: string): void => {
    if (closed || !kept.has(environmentId) || machine.hold?.route === route) return
    machine.hold?.release()
    const release = deps.clients.hold?.(route, (up) => {
      if (machine.hold?.route !== route) return
      // The connection makes itself again, and what is followed on it is
      // followed anew then, from where it was heard to.
      if (!up) {
        if (machine.up) lost(environmentId, machine, machine.up)
      } else if (!machine.up) void connect(environmentId)
    })
    machine.hold = release ? { route, release } : null
  }

  async function attempt(
    environmentId: string,
    machine: Machine,
    wake: boolean,
  ): Promise<({ ok: true } & MachineUp) | MachineRefusal> {
    const placed = await deps.place(environmentId)
    if (!placed.ok) return placed
    if (wake) {
      const woken = await deps.wake(placed.route)
      if (!woken.ok) return woken
    }
    const reached = await deps.clients.clientFor(placed.route)
    if (!reached.ok) return { ok: false, code: reached.code, message: reached.message }
    const up: MachineUp = { route: placed.route, name: reached.name, client: reached.client }
    if (machines.get(environmentId) !== machine) return { ok: true, ...up }
    machine.up = up
    machine.failed = null
    machine.tries = 0
    if (machine.retry) clearTimeout(machine.retry)
    machine.retry = null
    const over = () => lost(environmentId, machine, up)
    reached.client.closed.then(over, over)
    return { ok: true, ...up }
  }

  /** The machine's connection, made now when it is not there. */
  function connect(
    environmentId: string,
    wake = kept.get(environmentId)?.wake === true,
  ): Promise<({ ok: true } & MachineUp) | MachineRefusal> {
    const machine = of(environmentId)
    if (machine.up) return Promise.resolve({ ok: true, ...machine.up })
    machine.connecting ??= attempt(environmentId, machine, wake)
      .catch((error: unknown): MachineRefusal => ({ ok: false, code: 'unavailable', message: errorMessage(error) }))
      .then((answer) => {
        machine.connecting = null
        if (closed) return answer
        if (answer.ok) {
          // Held anew: a connection that ended for good took its hold with it.
          machine.hold?.release()
          machine.hold = null
          holdOpen(environmentId, machine, answer.route)
        } else {
          machine.failed = answer
          again(environmentId, machine)
        }
        deps.changed(environmentId)
        return answer
      })
    return machine.connecting
  }

  // Something here connected to a machine: whichever it was, the ones that are missed are looked for now.
  const stopHearing = deps.clients.onConnected(() => {
    for (const environmentId of kept.keys()) {
      const machine = of(environmentId)
      if (machine.up) continue
      if (machine.retry) clearTimeout(machine.retry)
      machine.retry = null
      machine.tries = 0
      void connect(environmentId)
    }
  })

  return {
    connect,
    up: (environmentId: string): MachineUp | null => machines.get(environmentId)?.up ?? null,
    /** Tried, and not there now. */
    failed: (environmentId: string): boolean => {
      const machine = machines.get(environmentId)
      return machine !== undefined && !machine.up && machine.failed !== null
    },
    /** Which machines to stay connected to from now on. */
    keep(wanted: ReadonlyMap<string, { wake: boolean }>): void {
      kept = wanted
      for (const [environmentId, machine] of machines) {
        if (kept.has(environmentId)) continue
        letGo(machine)
        // Its connection may still be up, for somebody else: this one is asked for again when it is needed.
        if (!machine.connecting) machines.delete(environmentId)
      }
      for (const environmentId of kept.keys()) {
        const machine = of(environmentId)
        if (machine.up) holdOpen(environmentId, machine, machine.up.route)
        else if (!machine.retry) void connect(environmentId)
      }
    },
    close(): void {
      closed = true
      stopHearing()
      for (const machine of machines.values()) letGo(machine)
      machines.clear()
    },
  }
}
