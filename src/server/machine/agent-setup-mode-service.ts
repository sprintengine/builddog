import type { AgentSetupMode } from '../../../packages/studio-protocol/src/agent-sync'
import { copy } from '../../shared/copy'
import type { AgentSyncService } from '../agent-sync/agent-sync-service'
import { machineAgentSetup, noteMachineAgentSetup, setAgentSetupFolder } from '../platform/agent-setup-mode'

// The setting that says which setup the agents that this machine starts read
// (`agentSync.setup`, `agentSync.setSetup`), as a desktop's server keeps it.
// The value lives in the data folder and in this process
// (platform/agent-setup-mode.ts), where every launch reads it.
//
// Choosing again changes only what a new chat starts with: a chat keeps the
// setup that it started in. The shell is told, so that it moves BuildDog's own
// hooks, skills and plugin entries (`onChosen`).

export type AgentSetupModeService = {
  /** The setup that this machine uses now. */
  get(): AgentSetupMode
  /** Choose the setup from now on. Choosing the one in use changes nothing. */
  set(setup: AgentSetupMode): AgentSetupMode
  /** Every change of the setup. Returns the unsubscriber. */
  onChanged(listener: (payload: { setup: AgentSetupMode }) => void): () => void
}

export type AgentSetupModeServiceOptions = {
  /** BuildDog's data folder, where the setting is kept. */
  dataDir: () => string
  /** Told each change, after it is recorded: the shell moves BuildDog's own entries from one setup to the other. */
  onChosen?: (setup: AgentSetupMode, previous: AgentSetupMode) => void
}

export function createAgentSetupModeService(options: AgentSetupModeServiceOptions): AgentSetupModeService {
  setAgentSetupFolder(options.dataDir())
  const listeners = new Set<(payload: { setup: AgentSetupMode }) => void>()
  return {
    get: machineAgentSetup,
    set(setup) {
      const previous = machineAgentSetup()
      if (setup === previous) return setup
      noteMachineAgentSetup(setup, { write: true })
      options.onChosen?.(setup, previous)
      for (const listener of listeners) listener({ setup })
      return setup
    },
    onChanged(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
  }
}

/**
 * Sync as a machine in global mode answers it: it neither offers its setup to
 * its paired machines nor takes one from them, and it takes no checksums
 * before a launch. In BuildDog's own setup every call goes straight through.
 * The paired machines are kept from it too, where it is made
 * (`peers`, core/studio-rpc.ts), so it asks none of them.
 */
export function syncOutsideGlobalSetup(sync: AgentSyncService, setup: () => AgentSetupMode): AgentSyncService {
  const global = () => setup() === 'global'
  const refused = { ok: false, code: 'not_found', message: copy.server.agentSync.globalSetup } as const
  return {
    ...sync,
    versions: async () => (global() ? { enabled: false, items: [] } : sync.versions()),
    read: async (item) => (global() ? refused : sync.read(item)),
    apply: async (input) => (global() ? refused : sync.apply(input)),
    beforeAgentLaunch: () => {
      if (!global()) sync.beforeAgentLaunch()
    },
  }
}
