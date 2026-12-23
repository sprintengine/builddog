import type {
  StudioAgentSyncMethod,
  StudioAgentSyncMethodMap,
  StudioGrant,
  StudioHandlerOf,
} from '../../../packages/studio-protocol/src/public'
import { copy } from '../../shared/copy'
import type { AgentSetupImportService } from '../agent-setup-import/agent-setup-import-service'
import type { ContainerSetupReceiver } from '../agent-sync/container-setups'
import type { AgentSetupModeService } from '../machine/agent-setup-mode-service'

// The router's answers to `agentSync.*`. The router has already held each
// method to its scope and its owner. Anyone who reads the workspaces here
// reads which setup the agents here use, and only an owner's connection
// chooses it. The one-time import of the person's existing setup is an
// owner's too. In a chat's container, the setups of the desktop that started
// it are written from an upload that its owner connection staged. Each change
// is carried out once per command id.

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

export function createStudioAgentSyncHandlers<A extends Asking>(
  options: StudioAgentSyncHandlerOptions<A>,
): StudioAgentSyncHandlers<A> {
  const { setup, importer, containerSetups } = options
  return {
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
