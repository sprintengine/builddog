// The By connection list (owner request 2026-12-10): the flat stream cut into
// a fold per machine that its chats run on. This computer's chats come first,
// and then each other machine in the order that its newest chat appears in
// the stream, so the machine used last sits nearest the top. The stream's own
// order is kept inside each fold, so no row changes seat when the list is
// grouped this way.

import type { ExecutionHostId } from '../../../../../shared/execution-host'
import { machineIdOf, type MachineRef } from '../../../../../shared/machine-identity'
import { chatMachineName, hostMachineRef } from '../../../hooks/useMachineIdentity'
import type { ChatListEntry } from '../otherMachines/remoteSessionsModel'

export type ChatConnection = {
  /** The fold's key: the machine's id, or `local` for this computer. */
  key: string
  machine: MachineRef
  /** The machine's own name; null for this computer. */
  name: string | null
}

const THIS_COMPUTER_KEY = 'local'

/**
 * Which machine a chat in the stream runs on. A chat held here runs on this
 * computer, or in the WSL distribution that its terminals run in; another
 * machine's chat runs on the machine that lists it.
 */
export function connectionOfEntry(entry: ChatListEntry): ChatConnection {
  if (entry.kind === 'remote') {
    const machine = entry.conversation.machine
    const id = machineIdOf(machine)
    return id
      ? { key: id, machine, name: entry.conversation.machineName }
      : { key: THIS_COMPUTER_KEY, machine: { kind: 'local' }, name: null }
  }
  const hostId: ExecutionHostId | null = entry.workspace.hostId ?? null // chat-locality-allow: where this chat's terminals run, which is the connection it is filed under
  const machine = hostMachineRef(hostId)
  const id = machineIdOf(machine)
  return id
    ? { key: id, machine, name: chatMachineName(null, hostId) }
    : { key: THIS_COMPUTER_KEY, machine: { kind: 'local' }, name: null }
}

/**
 * `entries` in the order given, cut into a section per connection. This
 * computer's section leads; the rest follow in the order their first chat
 * appears. A connection with no chat in the list has no section.
 */
export function sectionChatsByConnection<T extends ChatListEntry>(
  entries: readonly T[],
  connectionOf: (entry: T) => ChatConnection = connectionOfEntry,
): Array<{ connection: ChatConnection; entries: T[] }> {
  const sections = new Map<string, { connection: ChatConnection; entries: T[] }>()
  for (const entry of entries) {
    const connection = connectionOf(entry)
    const section = sections.get(connection.key)
    if (section) section.entries.push(entry)
    else sections.set(connection.key, { connection, entries: [entry] })
  }
  const ordered = [...sections.values()]
  const local = ordered.findIndex((section) => section.connection.key === THIS_COMPUTER_KEY)
  if (local > 0) ordered.unshift(...ordered.splice(local, 1))
  return ordered
}
