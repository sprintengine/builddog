import type { StudioAgentSyncMethodMap } from '../../../packages/studio-protocol/src/public'
import { copy } from '../../shared/copy'
import {
  familyOf,
  ok,
  refuse,
  refused,
  type FamilyHandlers,
  type KeepAnswer,
  type TakeUpload,
} from './studio-rpc-answers'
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

export function createStudioAgentSyncHandlers({
  setup,
  importer,
  containerSetups,
  takeUpload,
  kept,
}: {
  /** Which setup the agents here read; without it `agentSync.setup` and `agentSync.setSetup` are answered `unavailable`. */
  setup?: AgentSetupModeService
  /** The one-time import; without it `agentSync.importOffer` and `agentSync.import` are answered `unavailable`. */
  importer?: AgentSetupImportService
  /** In a chat's container that BuildDog made, what writes the desktop's setups; without it `agentSync.receiveSetups` is answered `unavailable`. */
  containerSetups?: ContainerSetupReceiver
  takeUpload: TakeUpload
  kept: KeepAnswer
}): FamilyHandlers<StudioAgentSyncMethodMap> {
  const mode = familyOf(() => setup, kept)
  const imports = familyOf(() => importer, kept)
  const setups = familyOf(() => containerSetups, kept)
  return {
    'agentSync.setup': () => mode.read('agentSync.setup', (service) => ({ setup: service.get() })),
    'agentSync.setSetup': ({ commandId, setup: chosen }, asking) =>
      mode.command('agentSync.setSetup', asking, commandId, (service) => ({ setup: service.set(chosen) })),
    'agentSync.importOffer': () => imports.read('agentSync.importOffer', (service) => service.offer()),
    'agentSync.import': ({ commandId, runtimes }, asking) =>
      imports.change('agentSync.import', asking, commandId, async (service) => {
        const done = await service.bringOver(runtimes)
        return done.ok ? ok({ imported: done.imported }) : refused(done)
      }),
    'agentSync.receiveSetups': ({ commandId, uploadId }, asking) =>
      setups.change('agentSync.receiveSetups', asking, commandId, async (receiver) => {
        const taken = takeUpload(asking, uploadId, commandId, 'file')
        if (!taken.ok) return taken
        try {
          const written = await receiver.receive(taken.bytes)
          return written ? ok(written) : refuse('invalid_params', copy.server.agentSync.notSetups)
        } finally {
          taken.settle(true)
        }
      }),
  }
}
