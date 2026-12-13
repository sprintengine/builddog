import type { EnvironmentRoute } from '../../../../packages/studio-protocol/src/environment'
import type { SharedPlaceEntry } from '../../../../packages/studio-protocol/src/places'
import { copy } from '../../../shared/copy'
import type { SavedSshEnvironment, SshEnvironmentResult } from '../../../shared/ssh-environments'
import { parseDestination } from './ssh-command'

// An SSH machine that this device learned from the shared list of places,
// opened with this computer's own ssh (docs/compatibility.md). The list names
// the machine by the destination that the person typed on the machine that
// shares it, and holds no key or login, so it opens only where this
// computer's SSH configuration and keys reach it. It is never reached through
// another machine.
//
// Nothing calls this in the background. A screen that offers the learned
// machine calls it when the person asks to open it. While SSH machines are
// off, nothing is tried and the screen is told why.

/** A learned SSH machine, as the shared list names it. */
export type LearnedSshPlace = Pick<Extract<SharedPlaceEntry, { kind: 'ssh' }>, 'id' | 'name' | 'ssh'>

/** The SSH machines that this computer keeps, as this needs them. */
export type LearnedSshMachines = {
  list(): ReadonlyArray<Pick<SavedSshEnvironment, 'id' | 'destination' | 'environmentId'>>
  get(id: string): Pick<SavedSshEnvironment, 'environmentId'> | null
  add(input: { destination: string; label?: string }): Promise<SshEnvironmentResult & { id?: string }>
  connect(id: string): Promise<SshEnvironmentResult>
  forget(id: string): Promise<SshEnvironmentResult>
}

/** A working route to the machine, or the reason in words that a screen can show. */
export type LearnedSshOutcome = { ok: true; route: EnvironmentRoute } | { ok: false; reason: string }

export async function openLearnedSshPlace(input: {
  place: LearnedSshPlace
  /** This computer's SSH machines; null, or `on` false, while SSH machines are off this session. */
  machines: LearnedSshMachines | null
  on: boolean
}): Promise<LearnedSshOutcome> {
  const { place, machines } = input
  const words = copy.main.environments.ssh
  if (!input.on || !machines) return { ok: false, reason: words.sshEnvironments.sshMachinesAreOff }
  const destination = parseDestination(place.ssh)
  if (!destination.ok) return { ok: false, reason: destination.message }
  // A machine kept here already, under the same server or the same destination, is the one opened.
  const saved = machines.list()
  const known =
    saved.find((entry) => entry.environmentId === place.id) ??
    saved.find((entry) => entry.destination === destination.destination.display)
  let id = known?.id
  if (!id) {
    const added = await machines.add({ destination: destination.destination.display, label: place.name })
    if (!added.ok) return { ok: false, reason: added.message }
    if (!added.id) return { ok: false, reason: words.learnedSsh.notConnected(place.name, '') }
    id = added.id
  }
  // What this function added is taken away again when it does not open, so nothing is left half kept.
  const undo = async () => {
    if (!known) await machines.forget(id)
  }
  const connected = await machines.connect(id)
  if (!connected.ok) {
    await undo()
    return { ok: false, reason: words.learnedSsh.notConnected(place.name, connected.message) }
  }
  if (machines.get(id)?.environmentId !== place.id) {
    await undo()
    return { ok: false, reason: words.learnedSsh.answersAsAnother(place.name) }
  }
  return { ok: true, route: { kind: 'ssh', machine: id } }
}
