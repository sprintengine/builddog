import type {
  AgentSyncHolds,
  AgentSyncItemState,
  AgentSyncPeerState,
} from '../../packages/studio-protocol/src/agent-sync'
import { copy } from './copy'

// What a row in agent sync says, the same on the desktop's Settings and on
// the phone's page for a paired desktop.

const words = copy.settings.agentSyncSection

/** A runtime's name, as a person knows it. */
export function agentSyncRuntimeName(runtime: string): string {
  return words.runtimeNames[runtime] ?? runtime
}

/** What a runtime's setup holds, in words: "CLAUDE.md, 14 skills, 3 plugins, 5 MCP servers". */
export function agentSyncHoldsWords(holds: AgentSyncHolds | null): string {
  if (!holds) return ''
  const parts = [
    holds.instructions,
    holds.skills > 0 ? words.skills(holds.skills) : null,
    holds.plugins > 0 ? words.plugins(holds.plugins) : null,
    holds.mcpServers > 0 ? words.mcpServers(holds.mcpServers) : null,
  ].filter((part): part is string => Boolean(part))
  return parts.join(', ')
}

/** The first paired machine that a runtime's setup waits on the person with, or null. */
export function agentSyncWaitingPeer(item: AgentSyncItemState): AgentSyncPeerState | null {
  return item.peers.find((peer) => peer.waiting) ?? null
}

/**
 * How a runtime's sync stands, in words, while sync is on. `there` names the
 * machine whose sync it is when that is not the one showing it.
 */
function syncWords(item: AgentSyncItemState, there: string | undefined, onPhone: boolean): string {
  if (item.problem) return item.problem
  if (item.tooLarge) return words.tooLarge
  const waiting = agentSyncWaitingPeer(item)
  if (waiting?.waiting === 'source')
    return onPhone && there
      ? words.chooseSourceOnDesktop(there, waiting.machineName)
      : there
        ? words.chooseSourceThere(there, waiting.machineName)
        : words.chooseSource(waiting.machineName)
  if (waiting?.waiting === 'conflict')
    return onPhone && there
      ? words.inConflictOnDesktop(there, waiting.machineName)
      : there
        ? words.inConflictThere(there, waiting.machineName)
        : words.inConflict(waiting.machineName)
  const newer = item.peers.find((peer) => peer.newer)
  if (newer) return words.updatingFrom(newer.machineName)
  // A runtime that has never had anything to sync has no version.
  if (!item.version) return words.nothingYet
  const same = item.peers.filter((peer) => peer.same).map((peer) => peer.machineName)
  const behind = item.peers.filter((peer) => !peer.same).map((peer) => peer.machineName)
  if (same.length > 0) return words.inSyncWith(same)
  if (behind.length > 0) return words.notYetOn(behind)
  return there ? words.onlyOn(there) : words.onlyHere
}

/**
 * A row's line: how its sync stands while sync is on, and what the setup
 * holds while it is off. `there` is the name of the machine whose sync it is,
 * when another machine or a phone shows it. A phone has no answers for a
 * setup that waits on the person (`onPhone`), so its line says that the
 * choice is made on a desktop.
 */
export function agentSyncRowLine(item: AgentSyncItemState, syncing: boolean, there?: string, onPhone = false): string {
  if (syncing) return syncWords(item, there, onPhone)
  return agentSyncHoldsWords(item.holds) || words.nothingYet
}

// The one-time import names a runtime as its folder in BuildDog's setup is
// named (`claude`), and a row shows it with the mark and the name of the
// agent CLI that runs it (`claude-code`).
const CLI_OF_IMPORT_RUNTIME: Readonly<Record<string, string>> = { claude: 'claude-code', kimi: 'kimi-code' }

/** The agent CLI that a runtime of the one-time import is shown as. */
export function agentSetupImportCli(runtime: string): string {
  return Object.hasOwn(CLI_OF_IMPORT_RUNTIME, runtime) ? CLI_OF_IMPORT_RUNTIME[runtime] : runtime
}
