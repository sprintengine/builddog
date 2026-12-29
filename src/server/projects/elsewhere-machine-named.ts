import type { McpConnectionContext } from '../../shared/modules/mcp-tools'
import type { EnvironmentEntry } from '../../shared/environments'
import type { ConversationEnvironments } from '../../main/automation/conversation-tools'
import { copy } from '../../shared/copy'
import { errorMessage } from '../../shared/errors'
import { agentRouteOf } from '../core/environment-chat-calls'

// The machine that a project's agent names for a thread (`machine` of
// `subagent.start`): by the name that `machine.list` gives it, however it is
// written, or by its environment id, as the calling agent may reach it.

export type MachineNamed =
  { ok: true; machine: { environmentId: string; name: string } | null } | { ok: false; code: string; message: string }

const sameName = (a: string, b: string): boolean => a.trim().toLowerCase() === b.trim().toLowerCase()

export function machineNamed(deps: {
  ownEnvironmentId(): string
  /** What this machine is called. */
  ownName(): string | null
  /** The machines that this computer knows; absent on a server that reaches none. */
  machines?: () => Promise<EnvironmentEntry[]>
  /** What a server that reaches no machines says of that. */
  noOtherMachines(): string
  place: ConversationEnvironments['place']
}) {
  const words = copy.server.projects.elsewhere
  return async (named: string, context: McpConnectionContext | undefined): Promise<MachineNamed> => {
    if (named === deps.ownEnvironmentId()) return { ok: true, machine: null }
    let known: EnvironmentEntry[]
    try {
      known = (await deps.machines?.()) ?? []
    } catch (error) {
      return { ok: false, code: 'unavailable', message: errorMessage(error) }
    }
    // The long-lived agents' container is no machine of the person's.
    const others = known.filter(
      (entry) => !entry.chatContainer?.residents && !entry.routes.some((route) => route.kind === 'local'),
    )
    const byId = others.filter((entry) => entry.environmentId === named)
    const found = byId.length > 0 ? byId : others.filter((entry) => sameName(entry.displayName, named))
    if (found.length === 0) {
      const own = deps.ownName()
      if (own && sameName(own, named)) return { ok: true, machine: null }
      const names = others.filter((entry) => !entry.chatContainer).map((entry) => entry.displayName)
      if (names.length === 0) return { ok: false, code: 'unavailable', message: deps.noOtherMachines() }
      return { ok: false, code: 'unknown_environment', message: words.noSuchMachine(named, names.join(', ')) }
    }
    if (found.length > 1)
      return {
        ok: false,
        code: 'invalid_arguments',
        message: words.severalMachines(
          named,
          found.map((entry) => entry.environmentId ?? entry.displayName).join(', '),
        ),
      }
    const [entry] = found as [EnvironmentEntry]
    // A chat's container is that chat's alone, and a paired desktop's is reached by its windows only.
    if (entry.chatContainer || !agentRouteOf(entry.routes))
      return { ok: false, code: 'invalid_arguments', message: words.cannotStartThere(entry.displayName) }
    if (!entry.environmentId)
      return {
        ok: false,
        code: 'unavailable',
        message: copy.server.core.machineTools.hasNotSaidWhichItIs(entry.displayName),
      }
    const placed = await deps.place({ environmentId: entry.environmentId, chatId: null }, context)
    if (!placed.ok) return placed
    return { ok: true, machine: { environmentId: entry.environmentId, name: entry.displayName } }
  }
}
