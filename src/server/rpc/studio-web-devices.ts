import type { StudioWebDevicesMethodMap, WebDevicesStatus } from '../../../packages/studio-protocol/src/public'
import { copy } from '../../shared/copy'
import { familyOf, refuse, type FamilyHandlers, type KeepAnswer } from './studio-rpc-answers'

// The router's answers to the paired browsers (`webDevices.*`): each method's
// call on the web listener's sessions and pair requests, once the router has
// held the grant to an owner's connection, which every one of them is. The
// listener is the web front door's, which starts after this server and hands
// its domain over (`provideWebDevices`); until it does, and on a Studio that
// runs none, every method is answered `unavailable` and the capability is not
// offered. A command is carried out once per command id.

/** The browsers paired with the web listener and the ones asking, as the front door holds them. */
export type StudioWebDevicesDomain = {
  /** The status as the client `clientId` is shown it: its own browser marked `current`. */
  status(clientId: string): WebDevicesStatus
  revoke(id: string): boolean
  approve(requestId: string, code: string): { ok: true } | { ok: false; message: string }
  decline(requestId: string): boolean
  /** Every change: a browser paired, removed or asking. */
  onChanged(listener: () => void): () => void
}

export function createStudioWebDevicesHandlers(
  /** The domain, once the front door gave it; null where no web listener runs. */
  webDevices: () => StudioWebDevicesDomain | null,
  kept: KeepAnswer,
): FamilyHandlers<StudioWebDevicesMethodMap> {
  const { read, command } = familyOf(webDevices, kept, (method) =>
    refuse('unavailable', copy.server.rpc.studioWebDevices.thisBuildDogRunsNoWeb(method)),
  )
  return {
    'webDevices.status': (_params, { grant }) => read('webDevices.status', (domain) => domain.status(grant.clientId)),
    'webDevices.revoke': ({ commandId, id }, asking) =>
      command('webDevices.revoke', asking, commandId, (domain) => ({ revoked: domain.revoke(id) })),
    'webDevices.approve': ({ commandId, requestId, code }, asking) =>
      command('webDevices.approve', asking, commandId, (domain) => domain.approve(requestId, code)),
    'webDevices.decline': ({ commandId, requestId }, asking) =>
      command('webDevices.decline', asking, commandId, (domain) => ({ declined: domain.decline(requestId) })),
  }
}
