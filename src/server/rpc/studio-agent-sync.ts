import type {
  StudioAgentSyncMethod,
  StudioAgentSyncMethodMap,
  StudioGrant,
  StudioHandlerOf,
} from '../../../packages/studio-protocol/src/public'
import { copy } from '../../shared/copy'
import type { AgentSyncResult, AgentSyncService } from '../agent-sync/agent-sync-service'
import type { AgentSetupImportService } from '../agent-setup-import/agent-setup-import-service'
import type { ContainerSetupReceiver } from '../agent-sync/container-setups'
import type { AgentSetupModeService } from '../machine/agent-setup-mode-service'

// The router's answers to `agentSync.*` (agent-sync-service.ts decides them).
// The router has already held each method to its scope, and the ones that
// read a whole setup or settle sync here to an owner's connection, so a
// paired machine that is not the owner's own reaches only `versions` and
// `read`, on its workspace read. A settings change is carried out once per
// command id. Beside sync, which setup the agents here read: anyone who reads
// the workspaces here reads it, and only an owner's connection chooses it,
// once per command id. The one-time import of the person's existing setup is
// an owner's too, and is carried out once per command id. In a chat's
// container, the setups of the desktop that started it are written from an
// upload that its owner connection staged, once per command id.

type Asking = { grant: StudioGrant }

export type StudioAgentSyncHandlers<A extends Asking = Asking> = {
  readonly [M in StudioAgentSyncMethod]: StudioHandlerOf<StudioAgentSyncMethodMap[M], A>
}

type Answer<T, C extends string> = { ok: true; result: T } | { ok: false; error: { code: C; message: string } }

/**
 * The bytes of an upload that the asking connection staged as a file, spent by
 * the command, and let go of with `settle` once it is answered.
 */
export type TakeStudioUpload<A> = (
  asking: A,
  uploadId: string,
  commandId: string,
) =>
  | { ok: true; bytes: Buffer; settle: () => void }
  | { ok: false; error: { code: 'not_found' | 'invalid_params'; message: string } }

export type StudioAgentSyncHandlerOptions<A extends Asking = Asking> = {
  /** Sync on this machine; without it every method is answered `unavailable`. */
  sync?: AgentSyncService
  /** Which setup the agents here read; without it `agentSync.setup` and `agentSync.setSetup` are answered `unavailable`. */
  setup?: AgentSetupModeService
  /** The one-time import; without it `agentSync.importOffer` and `agentSync.import` are answered `unavailable`. */
  importer?: AgentSetupImportService
  /** In a chat's container that BuildDog made, what writes the desktop's setups; without it `agentSync.receiveSetups` is answered `unavailable`. */
  containerSetups?: ContainerSetupReceiver
  takeUpload: TakeStudioUpload<A>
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
  const { sync, setup, importer, containerSetups } = options
  return {
    'agentSync.versions': async () =>
      sync ? { ok: true, result: await sync.versions() } : unserved('agentSync.versions'),
    'agentSync.read': async ({ item }) => (sync ? answer(await sync.read(item)) : unserved('agentSync.read')),
    'agentSync.readSetup': async ({ item }) =>
      sync ? answer(await sync.readSetup(item)) : unserved('agentSync.readSetup'),
    'agentSync.state': async () => (sync ? { ok: true, result: await sync.state() } : unserved('agentSync.state')),
    'agentSync.setSettings': ({ commandId, ...patch }, asking) => {
      if (!sync) return unserved('agentSync.setSettings')
      return options.kept('agentSync.setSettings', asking, commandId, async () => answer(await sync.setSettings(patch)))
    },
    'agentSync.settle': ({ commandId, ...input }, asking) => {
      if (!sync) return unserved('agentSync.settle')
      return options.kept('agentSync.settle', asking, commandId, async () => answer(await sync.settle(input)))
    },
    'agentSync.compare': async (input) => (sync ? answer(await sync.compare(input)) : unserved('agentSync.compare')),
    'agentSync.setup': async () => (setup ? { ok: true, result: { setup: setup.get() } } : unserved('agentSync.setup')),
    'agentSync.setSetup': ({ commandId, setup: chosen }, asking) => {
      if (!setup) return unserved('agentSync.setSetup')
      return options.kept('agentSync.setSetup', asking, commandId, async () => ({
        ok: true,
        result: { setup: setup.set(chosen) },
      }))
    },
    'agentSync.importOffer': async () =>
      importer ? { ok: true, result: await importer.offer() } : unserved('agentSync.importOffer'),
    'agentSync.import': ({ commandId, runtimes }, asking) => {
      if (!importer) return unserved('agentSync.import')
      return options.kept('agentSync.import', asking, commandId, async () => {
        const done = await importer.bringOver(runtimes)
        return done.ok
          ? { ok: true, result: { imported: done.imported } }
          : { ok: false, error: { code: done.code, message: done.message } }
      })
    },
    'agentSync.receiveSetups': ({ commandId, uploadId }, asking) => {
      if (!containerSetups) return unserved('agentSync.receiveSetups')
      return options.kept('agentSync.receiveSetups', asking, commandId, async () => {
        const taken = options.takeUpload(asking, uploadId, commandId)
        if (!taken.ok) return taken
        try {
          const written = await containerSetups.receive(taken.bytes)
          if (!written)
            return { ok: false, error: { code: 'invalid_params', message: copy.server.agentSync.notSetups } }
          return { ok: true, result: written }
        } finally {
          taken.settle()
        }
      })
    },
  }
}
