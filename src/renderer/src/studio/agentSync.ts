import {
  studioGrantAllows,
  STUDIO_AGENT_SYNC_CAPABILITY,
  STUDIO_AGENT_SYNC_SETTLE_CAPABILITY,
  type AgentSyncSettle,
  type AgentSyncState,
} from '../../../../packages/studio-protocol/src/public'
import { environmentCommandId, holdEnvironmentStudio, type EnvironmentTarget } from './environmentStudio'

// Agent sync on one machine (`agentSync.*`), for Settings: this window's own
// machine under Agents, and a paired machine under its row in Machines. Both
// are asked over the window's connection to that machine, held while the
// section is on screen. Reading and changing sync is an owner's, so a machine
// whose pairing with this one is not the owner's own answers null, as does
// one from before sync, and Settings shows nothing for it.

export type AgentSyncHold = {
  /** Sync there, or null where it is not served or this window may not read it. */
  read(): Promise<AgentSyncState | null>
  /** Every change to sync there, and the state again once the connection is back. Returns the unsubscriber. */
  follow(deliver: (state: AgentSyncState) => void): () => void
  /** Turn sync there on or off. */
  setEnabled(enabled: boolean): Promise<AgentSyncState>
  /** Whether the machine there takes the person's answer for a setup that waits on them (`agent-sync-settle`). */
  canSettle(): Promise<boolean>
  /** The person's answer there: keep that machine's setup, or take the other machine's. */
  settle(answer: AgentSyncSettle): Promise<AgentSyncState>
  release(): void
}

export function holdAgentSync(target: EnvironmentTarget): AgentSyncHold {
  const held = holdEnvironmentStudio(target)
  const read = async (): Promise<AgentSyncState | null> => {
    const client = await held.client
    if (!client.supports(STUDIO_AGENT_SYNC_CAPABILITY) || !studioGrantAllows(client.grant, 'agentSync.state'))
      return null
    return client.request('agentSync.state', {})
  }
  return {
    read,
    follow(deliver) {
      let ended = false
      let stop: (() => void) | null = null
      void held.client.then(
        (client) => {
          if (ended || !client.supports(STUDIO_AGENT_SYNC_CAPABILITY)) return
          if (!studioGrantAllows(client.grant, 'agentSync.state')) return
          stop = client.subscribe('agentSync.changed', {}, { onPayload: deliver })
        },
        () => undefined,
      )
      const unwatch = held.onState((state) => {
        if (state === 'open')
          void read().then(
            (next) => {
              if (next && !ended) deliver(next)
            },
            () => undefined,
          )
      })
      return () => {
        ended = true
        stop?.()
        unwatch()
      }
    },
    async setEnabled(enabled) {
      const client = await held.client
      return client.request('agentSync.setSettings', { commandId: environmentCommandId(), enabled })
    },
    async canSettle() {
      const client = await held.client
      return client.supports(STUDIO_AGENT_SYNC_SETTLE_CAPABILITY) && studioGrantAllows(client.grant, 'agentSync.settle')
    },
    async settle(answer) {
      const client = await held.client
      return client.request('agentSync.settle', { commandId: environmentCommandId(), ...answer })
    },
    release: () => held.release(),
  }
}
