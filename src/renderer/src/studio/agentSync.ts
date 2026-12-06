import {
  STUDIO_AGENT_SYNC_CAPABILITY,
  type AgentSyncComparison,
  type AgentSyncSettingsPatch,
  type AgentSyncState,
} from '../../../../packages/studio-protocol/src/public'
import { followWindowStudioPush, rereadOnReopen } from './windowStudioPush'
import { windowStudioClient } from './windowStudioClient'

// The window's way to sync of the agents' instructions on its own machine
// (`agentSync.*`): Settings reads and follows it, and the diff window
// compares and applies. Every machine settles its own sync, so this is only
// ever asked of the window's own BuildDog. One from before sync answers
// `null` to `readAgentSync`, and Settings shows nothing for it.

function commandId(): string {
  const crypto = (globalThis as { crypto?: { randomUUID?: () => string } }).crypto
  return crypto?.randomUUID?.() ?? `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`
}

/** Sync on this machine, or null where its BuildDog does not serve it. */
export async function readAgentSync(): Promise<AgentSyncState | null> {
  const client = await windowStudioClient()
  if (!client.supports(STUDIO_AGENT_SYNC_CAPABILITY)) return null
  return client.request('agentSync.state', {})
}

/** Every change to sync on this machine, read again after the window's connection comes back. */
export function followAgentSync(deliver: (state: AgentSyncState) => void): () => void {
  return followWindowStudioPush({
    topic: 'agentSync.changed',
    params: {},
    capability: STUDIO_AGENT_SYNC_CAPABILITY,
    onPayload: deliver,
    reread: rereadOnReopen(
      () => readAgentSync(),
      (state) => {
        if (state) deliver(state)
      },
    ),
  })
}

export async function setAgentSyncSettings(patch: AgentSyncSettingsPatch): Promise<AgentSyncState> {
  const client = await windowStudioClient()
  return client.request('agentSync.setSettings', { commandId: commandId(), ...patch })
}

export type AgentSyncTarget = { item: string; connectionId: string; checksum: string }

export async function compareAgentSync(target: AgentSyncTarget): Promise<AgentSyncComparison> {
  const client = await windowStudioClient()
  return client.request('agentSync.compare', target)
}

export async function applyAgentSync(
  target: AgentSyncTarget & { keep: 'incoming' | 'local'; localChecksum: string | null },
): Promise<AgentSyncState> {
  const client = await windowStudioClient()
  return client.request('agentSync.apply', { commandId: commandId(), ...target })
}
