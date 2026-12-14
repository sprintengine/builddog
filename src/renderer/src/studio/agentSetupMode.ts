import {
  STUDIO_AGENT_SYNC_SETUP_CAPABILITY,
  studioGrantAllows,
  type AgentSetupMode,
} from '../../../../packages/studio-protocol/src/public'
import type { StudioClient } from '../../../../packages/client-runtime/src/public'
import { environmentCommandId, holdEnvironmentStudio, type EnvironmentTarget } from './environmentStudio'
import { followWindowStudioPush, rereadOnReopen } from './windowStudioPush'
import { windowStudioClient } from './windowStudioClient'

// Which setup the agents on a machine read (`agentSync.setup`): this window's
// own machine's, or a paired machine's over the window's connection to it.
// Settings ▸ Agents shows this machine's choice, and a paired desktop's row
// in Settings ▸ Machines shows that machine's. A machine whose BuildDog is
// from before the choice reads as using BuildDog's own setup, which is all
// that it can use, and cannot be changed from here.

/** A machine's setup, and whether this window may choose it there. */
export type AgentSetupView = { setup: AgentSetupMode; canChoose: boolean }

const OLDER: AgentSetupView = { setup: 'builddog', canChoose: false }

async function readOver(client: StudioClient): Promise<AgentSetupView> {
  if (!client.supports(STUDIO_AGENT_SYNC_SETUP_CAPABILITY)) return OLDER
  const { setup } = await client.request('agentSync.setup', {})
  return { setup, canChoose: studioGrantAllows(client.grant, 'agentSync.setSetup') }
}

async function chooseOver(client: StudioClient, setup: AgentSetupMode): Promise<AgentSetupMode> {
  return (await client.request('agentSync.setSetup', { commandId: environmentCommandId(), setup })).setup
}

/** A machine's setup, followed while held. */
export type HeldAgentSetup = {
  /** Choose the setup there. Rejects with the machine's refusal. */
  choose(setup: AgentSetupMode): Promise<void>
  release(): void
}

/**
 * Follow a machine's setup until released: `target` names a paired machine,
 * and null is this window's own. `deliver` hears the setup as it is now, and
 * again each time it changes there, from any window or phone.
 */
export function holdAgentSetup(
  target: EnvironmentTarget | null,
  deliver: (view: AgentSetupView) => void,
): HeldAgentSetup {
  let alive = true
  let canChoose = false
  const hand = (view: AgentSetupView) => {
    canChoose = view.canChoose
    if (alive) deliver(view)
  }
  const pushed = (setup: AgentSetupMode) => hand({ setup, canChoose })

  if (target === null) {
    const read = () => windowStudioClient().then(readOver)
    void read().then(hand, () => undefined)
    const stop = followWindowStudioPush({
      topic: 'agentSync.setupChanged',
      params: {},
      capability: STUDIO_AGENT_SYNC_SETUP_CAPABILITY,
      onPayload: (payload) => pushed(payload.setup),
      reread: rereadOnReopen(read, hand),
    })
    return {
      choose: async (setup) => pushed(await chooseOver(await windowStudioClient(), setup)),
      release: () => {
        alive = false
        stop()
      },
    }
  }

  const held = holdEnvironmentStudio(target)
  let unsubscribe: (() => void) | null = null
  const read = () => held.client.then(readOver).then(hand, () => undefined)
  void held.client.then(
    (client) => {
      if (!alive) return
      void read()
      if (client.supports(STUDIO_AGENT_SYNC_SETUP_CAPABILITY))
        unsubscribe = client.subscribe('agentSync.setupChanged', {}, { onPayload: (payload) => pushed(payload.setup) })
    },
    () => undefined,
  )
  // What changed while the connection was down is read again once it is back.
  const stopState = held.onState((state) => {
    if (state === 'open') void read()
  })
  return {
    choose: async (setup) => pushed(await chooseOver(await held.client, setup)),
    release: () => {
      alive = false
      unsubscribe?.()
      stopState()
      held.release()
    },
  }
}
