import type {
  StudioAgentSyncMethod,
  StudioAgentSyncMethodMap,
  StudioGrant,
  StudioHandlerOf,
} from '../../../packages/studio-protocol/src/public'
import { copy } from '../../shared/copy'
import type { AgentSyncResult, AgentSyncService } from '../agent-sync/agent-sync-service'
import type { AgentSetupModeService } from '../machine/agent-setup-mode-service'

// The router's answers to `agentSync.*` (agent-sync-service.ts decides them).
// The router has already held each method to its scope, and the four that
// settle sync here to an owner's connection, so a paired machine reaches only
// `versions` and `read`, on its workspace read. A settings change and an
// apply are each carried out once per command id. Beside sync, which setup
// the agents here read: anyone who reads the workspaces here reads it, and
// only an owner's connection chooses it, once per command id.

type Asking = { grant: StudioGrant }

export type StudioAgentSyncHandlers<A extends Asking = Asking> = {
  readonly [M in StudioAgentSyncMethod]: StudioHandlerOf<StudioAgentSyncMethodMap[M], A>
}

type Answer<T, C extends string> = { ok: true; result: T } | { ok: false; error: { code: C; message: string } }

export type StudioAgentSyncHandlerOptions<A extends Asking = Asking> = {
  /** Sync on this machine; without it every method is answered `unavailable`. */
  sync?: AgentSyncService
  /** Which setup the agents here read; without it `agentSync.setup` and `agentSync.setSetup` are answered `unavailable`. */
  setup?: AgentSetupModeService
  /** The first answer to a command id, for every retry of it; new work otherwise. */
  kept<R, C extends string>(
    method: StudioAgentSyncMethod,
    asking: A,
    commandId: string,
    work: () => Promise<Answer<R, C>>,
  ): Promise<Answer<R, C | 'unavailable'>>
}

const unserved = (method: StudioAgentSyncMethod) =>
  ({ ok: false, error: { code: 'unavailable', message: copy.server.agentSync.notServed(method) } }) as const

function answer<T, C extends string>(result: AgentSyncResult<T, C>): Answer<T, C | 'unavailable'> {
  return result.ok
    ? { ok: true, result: result.value }
    : { ok: false, error: { code: result.code, message: result.message } }
}

export function createStudioAgentSyncHandlers<A extends Asking>(
  options: StudioAgentSyncHandlerOptions<A>,
): StudioAgentSyncHandlers<A> {
  const { sync, setup } = options
  return {
    'agentSync.versions': async () =>
      sync ? { ok: true, result: await sync.versions() } : unserved('agentSync.versions'),
    'agentSync.read': async ({ item }) => (sync ? answer(await sync.read(item)) : unserved('agentSync.read')),
    'agentSync.state': async () => (sync ? { ok: true, result: await sync.state() } : unserved('agentSync.state')),
    'agentSync.setSettings': ({ commandId, ...patch }, asking) => {
      if (!sync) return unserved('agentSync.setSettings')
      return options.kept('agentSync.setSettings', asking, commandId, async () => answer(await sync.setSettings(patch)))
    },
    'agentSync.compare': async (input) => (sync ? answer(await sync.compare(input)) : unserved('agentSync.compare')),
    'agentSync.apply': ({ commandId, ...input }, asking) => {
      if (!sync) return unserved('agentSync.apply')
      return options.kept('agentSync.apply', asking, commandId, async () => answer(await sync.apply(input)))
    },
    'agentSync.setup': async () => (setup ? { ok: true, result: { setup: setup.get() } } : unserved('agentSync.setup')),
    'agentSync.setSetup': ({ commandId, setup: chosen }, asking) => {
      if (!setup) return unserved('agentSync.setSetup')
      return options.kept('agentSync.setSetup', asking, commandId, async () => ({
        ok: true,
        result: { setup: setup.set(chosen) },
      }))
    },
  }
}
