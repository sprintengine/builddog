import type {
  MeshConnection,
  MeshEvent,
  MeshLiveState,
  MeshPairResult,
  MeshRequestPairingResult,
  StudioTailnetMethodMap,
  TailnetApprovePairRequestView,
  TailnetForgetMachineResult,
  TailnetLiveState,
  TailnetPairingOfferView,
  TailnetPeerScan,
  TailnetPushPayload,
  TailnetRemoteStatus,
  TailnetScope,
  TailnetShareResult,
  TailnetShareStatus,
} from '../../../packages/studio-protocol/src/public'
import { remoteControlRefusal } from '../policy/remote-control-policy'
import { familyOf, refuse, type FamilyHandlers, type KeepAnswer, type Refused } from './studio-rpc-answers'
import type { StudioRequestContext } from './studio-rpc-types'

// The router's answers to the tailnet family (`tailnet.*`, `mesh.*`): each
// method's domain call, once the router has held the grant to an owner's
// connection, and the window-only ones to Studio's own desktop windows (the
// method table says which, and why). What is left here is the family's own
// rules:
// - a command is carried out once per command id, a retry answered with the
//   first answer, so a retried offer is not a second code;
// - an answer to a pairing request says which door it came through
//   (`via`): a window's, which alone may approve an MCP client's sign-in and
//   which the service audits itself, or one the router already audits.

/** Which door an answer to a pairing request came through; `tool` is one audited before the service sees it. */
export type TailnetAnswerVia = 'window' | 'tool'

/** This machine's tailnet listener and the machines it drives, as the gateway holds them. */
export type StudioTailnetDomain = {
  status(): TailnetRemoteStatus
  liveState(): TailnetLiveState
  setEnabled(enabled: boolean): Promise<TailnetRemoteStatus>
  setHttps(enabled: boolean): Promise<TailnetRemoteStatus>
  offerPairing(scopes: TailnetScope[] | undefined): TailnetPairingOfferView
  cancelPairing(): TailnetRemoteStatus
  approvePairRequest(input: { id: string; scopes: TailnetScope[]; code: string }): TailnetApprovePairRequestView
  denyPairRequest(id: string, via: TailnetAnswerVia): TailnetRemoteStatus
  revokeDevice(id: string): TailnetRemoteStatus
  updateDeviceScopes(id: string, scopes: TailnetScope[]): TailnetRemoteStatus
  forgetMachine(input: { deviceIds?: string[]; connectionId?: string }): TailnetForgetMachineResult
  resetMcpRegistrations(): TailnetRemoteStatus
  peers(): Promise<TailnetPeerScan>
  shares(): Promise<TailnetShareStatus>
  share(localPort: number): Promise<TailnetShareResult>
  unshare(servePort: number): Promise<TailnetShareResult>
  /** Every change to the listener, its requests and its live connections. */
  onChanged(listener: (payload: TailnetPushPayload) => void): () => void
  mesh: {
    connections(): MeshConnection[]
    liveState(): MeshLiveState
    pair(pairingUrl: string): Promise<MeshPairResult>
    requestPairing(input: {
      endpoint: string
      scopes?: TailnetScope[]
      reverseScopes?: TailnetScope[]
    }): Promise<MeshRequestPairingResult>
    cancelPairing(requestId: string): void
    forget(connectionId: string): MeshConnection[]
    /** Every whole-app fact of the mesh: a machine paired, forgotten, identified, answering, asked. */
    onChanged(listener: (event: MeshEvent) => void): () => void
  }
}

/** What the listener says when a client starts following it: nothing happened, here it is. */
export function currentTailnet(tailnet: StudioTailnetDomain): TailnetPushPayload {
  const live = tailnet.liveState()
  return { revision: live.revision, event: { kind: 'current' }, status: tailnet.status(), live }
}

/** The same for the mesh: the requests waiting and each machine's last reachability. */
export function currentMesh(tailnet: StudioTailnetDomain): MeshEvent {
  return { kind: 'current', ...tailnet.mesh.liveState() }
}

// Refused in the managed policy's words while it switches remote control off
// (`remoteControlRefusal`): what turns the gateway or its HTTPS on, shares a
// port, or pairs in either direction. What turns things off, revokes or
// forgets is always allowed.
const blockedByPolicy = (): Refused<'unavailable'> | null => {
  const words = remoteControlRefusal()
  return words ? refuse('unavailable', words) : null
}

/** The router audits every mutation but a window's, as its rule says. */
function auditedByRouter(context: StudioRequestContext): boolean {
  return context.audited ?? !context.ownWindow
}

export function createStudioTailnetHandlers(
  tailnet: StudioTailnetDomain | undefined,
  kept: KeepAnswer,
): FamilyHandlers<StudioTailnetMethodMap> {
  const { read, command } = familyOf(() => tailnet, kept)

  return {
    'tailnet.status': () => read('tailnet.status', (domain) => domain.status()),
    'tailnet.liveState': () => read('tailnet.liveState', (domain) => domain.liveState()),
    'tailnet.setEnabled': ({ commandId, enabled }, asking) =>
      (enabled ? blockedByPolicy() : null) ??
      command('tailnet.setEnabled', asking, commandId, (domain) => domain.setEnabled(enabled)),
    'tailnet.setHttps': ({ commandId, enabled }, asking) =>
      (enabled ? blockedByPolicy() : null) ??
      command('tailnet.setHttps', asking, commandId, (domain) => domain.setHttps(enabled)),
    'tailnet.offerPairing': ({ commandId, scopes }, asking) =>
      blockedByPolicy() ?? command('tailnet.offerPairing', asking, commandId, (domain) => domain.offerPairing(scopes)),
    'tailnet.cancelPairing': ({ commandId }, asking) =>
      command('tailnet.cancelPairing', asking, commandId, (domain) => domain.cancelPairing()),
    // Served to a window only (the table's `window`), which is the door that
    // may approve an MCP client's sign-in.
    'tailnet.approvePairRequest': ({ commandId, id, scopes, code }, asking) =>
      blockedByPolicy() ??
      command('tailnet.approvePairRequest', asking, commandId, (domain) =>
        domain.approvePairRequest({ id, scopes, code }),
      ),
    'tailnet.denyPairRequest': ({ commandId, id }, asking) =>
      command('tailnet.denyPairRequest', asking, commandId, (domain) =>
        domain.denyPairRequest(id, auditedByRouter(asking.context) ? 'tool' : 'window'),
      ),
    'tailnet.revokeDevice': ({ commandId, id }, asking) =>
      command('tailnet.revokeDevice', asking, commandId, (domain) => domain.revokeDevice(id)),
    'tailnet.updateDeviceScopes': ({ commandId, id, scopes }, asking) =>
      command('tailnet.updateDeviceScopes', asking, commandId, (domain) => domain.updateDeviceScopes(id, scopes)),
    'tailnet.forgetMachine': ({ commandId, deviceIds, connectionId }, asking) =>
      command('tailnet.forgetMachine', asking, commandId, (domain) =>
        domain.forgetMachine({ deviceIds, connectionId }),
      ),
    'tailnet.resetMcpRegistrations': ({ commandId }, asking) =>
      command('tailnet.resetMcpRegistrations', asking, commandId, (domain) => domain.resetMcpRegistrations()),
    'tailnet.peers': () => read('tailnet.peers', (domain) => domain.peers()),
    'tailnet.shares': () => read('tailnet.shares', (domain) => domain.shares()),
    'tailnet.share': ({ commandId, localPort }, asking) =>
      blockedByPolicy() ?? command('tailnet.share', asking, commandId, (domain) => domain.share(localPort)),
    'tailnet.unshare': ({ commandId, servePort }, asking) =>
      command('tailnet.unshare', asking, commandId, (domain) => domain.unshare(servePort)),
    'mesh.connections': () => read('mesh.connections', (domain) => domain.mesh.connections()),
    'mesh.liveState': () => read('mesh.liveState', (domain) => domain.mesh.liveState()),
    'mesh.pair': ({ commandId, pairingUrl }, asking) =>
      blockedByPolicy() ?? command('mesh.pair', asking, commandId, (domain) => domain.mesh.pair(pairingUrl)),
    'mesh.requestPairing': ({ commandId, endpoint, scopes, reverseScopes }, asking) =>
      blockedByPolicy() ??
      command('mesh.requestPairing', asking, commandId, (domain) =>
        domain.mesh.requestPairing({ endpoint, scopes, reverseScopes }),
      ),
    'mesh.cancelPairing': ({ commandId, requestId }, asking) =>
      command('mesh.cancelPairing', asking, commandId, (domain) => {
        domain.mesh.cancelPairing(requestId)
        return {}
      }),
    'mesh.forget': ({ commandId, connectionId }, asking) =>
      command('mesh.forget', asking, commandId, (domain) => domain.mesh.forget(connectionId)),
  }
}
