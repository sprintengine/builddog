import { randomUUID } from 'node:crypto'
import { StudioError, type StudioClient } from '../../../packages/client-runtime/src/public'
import {
  readPlaceAdmission,
  STUDIO_SHARED_PLACES_CAPABILITY,
  type EnvironmentId,
  type MeshConnection,
  type PlaceAdmission,
  type PlaceAdmissionNode,
  type PlaceIntroduction,
  type StudioGrant,
  type TailnetDevice,
} from '../../../packages/studio-protocol/src/public'
import { copy } from '../../shared/copy'
import { tailnetDeviceIsOwners } from '../../shared/tailnet'

// Introductions (`places.introduce` and `places.admit`; the rules are at the
// top of `places.ts`). One machine serves both halves: it introduces the
// devices that it lets in to the machines that it is paired with, and it
// admits the devices that those machines introduce to it.
//
// Both halves are held to the same asker: a paired device (`tailnet:` client
// id) that holds `machine:operate` and that was paired directly. A browser
// tab, a window, an app and a device carried into a container are refused,
// and so is a device that was itself introduced, so no chain grows.

/** The node that a device is bound to, as whois named it; a null id while it is not bound. */
type BoundNode = { stableNodeId: string | null; name: string | null; loginName: string | null }

/** The devices that this machine lets in, as an introduction reads and mints them. */
export type IntroductionDevices = {
  introductionOf(deviceId: string): {
    device: TailnetDevice
    node: BoundNode | null
  } | null
  admit(input: {
    introducerId: string
    deviceName: string
    node: PlaceAdmissionNode
  }): { device: TailnetDevice; deviceToken: string; endpoint: string } | null
}

/** The machines that this one is paired with. */
export type IntroductionMesh = {
  listConnections(): MeshConnection[]
  askStudio<T>(connectionId: string, work: (client: StudioClient) => Promise<T>): Promise<T>
}

type Refusal<C extends string> = { ok: false; error: { code: C; message: string } }
type Answer<T, C extends string> = { ok: true; result: T } | Refusal<C>

export type Introductions = {
  introduce(
    grant: StudioGrant,
    placeId: EnvironmentId,
  ): Promise<Answer<PlaceIntroduction, 'owner_required' | 'not_found' | 'conflict' | 'unavailable'>>
  admit(
    grant: StudioGrant,
    input: { deviceName: string; node: PlaceAdmissionNode },
  ): Answer<PlaceAdmission, 'owner_required' | 'unavailable'>
}

const TAILNET_CLIENT = 'tailnet:'

function refuse<C extends string>(code: C, message: string): Refusal<C> {
  return { ok: false, error: { code, message } }
}

/** A machine pairing that may introduce: the owner's own, and paired by hand rather than by introduction. */
export function canIntroduceThrough(connection: MeshConnection): boolean {
  return connection.pairedVia !== 'introduction' && tailnetDeviceIsOwners(connection.scopes)
}

export function createIntroductions(options: {
  devices: () => IntroductionDevices
  mesh: () => IntroductionMesh
}): Introductions {
  /** The asking device, when it may take part in an introduction at all. */
  function directOwnersDevice(
    grant: StudioGrant,
  ): { ok: true; device: TailnetDevice; node: BoundNode | null } | Refusal<'owner_required'> {
    const deviceId = grant.clientId.startsWith(TAILNET_CLIENT) ? grant.clientId.slice(TAILNET_CLIENT.length) : ''
    if (!deviceId || !grant.owner) return refuse('owner_required', copy.server.sharedPlaces.devicesOnly)
    // The device as it stands in the store, not only as the grant said it when
    // the connection opened: a device narrowed since then is refused.
    const found = options.devices().introductionOf(deviceId)
    if (!found || !tailnetDeviceIsOwners(found.device.scopes))
      return refuse('owner_required', copy.server.sharedPlaces.devicesOnly)
    if (found.device.origin.kind === 'introduced')
      return refuse('owner_required', copy.server.sharedPlaces.introducedCannotIntroduce)
    return { ok: true, device: found.device, node: found.node }
  }

  return {
    async introduce(grant, placeId) {
      const asker = directOwnersDevice(grant)
      if (!asker.ok) return asker
      if (!asker.node?.stableNodeId) return refuse('conflict', copy.server.sharedPlaces.noNode)
      const node: PlaceAdmissionNode = {
        stableNodeId: asker.node.stableNodeId,
        name: asker.node.name,
        loginName: asker.node.loginName,
      }
      const mesh = options.mesh()
      const through = mesh
        .listConnections()
        .find((connection) => connection.environmentId === placeId && canIntroduceThrough(connection))
      if (!through) return refuse('not_found', copy.server.sharedPlaces.notPairedThere)
      // A machine away throws here, and is answered `unavailable` by the router.
      const answered = await mesh.askStudio(through.id, async (client) => {
        if (client.welcome.environment.id !== placeId)
          return refuse('conflict', copy.server.sharedPlaces.answersAsAnother)
        if (!client.supports(STUDIO_SHARED_PLACES_CAPABILITY))
          return refuse('unavailable', copy.server.sharedPlaces.tooOld)
        try {
          const result: unknown = await client.request('places.admit', {
            commandId: randomUUID(),
            deviceName: asker.device.name,
            node,
          })
          return { ok: true as const, result }
        } catch (error) {
          if (!(error instanceof StudioError)) throw error
          const code = error.code === 'owner_required' || error.code === 'conflict' ? error.code : 'unavailable'
          return refuse(code, error.message)
        }
      })
      if (!answered.ok) return answered
      const admission = readPlaceAdmission(answered.result)
      if (!admission) return refuse('unavailable', copy.server.sharedPlaces.notAdmitted)
      return { ok: true, result: { ...admission, placeId, machineName: through.machineName } }
    },

    admit(grant, input) {
      const introducer = directOwnersDevice(grant)
      if (!introducer.ok) return introducer
      const minted = options.devices().admit({
        introducerId: introducer.device.id,
        deviceName: input.deviceName,
        node: input.node,
      })
      if (!minted) return refuse('unavailable', copy.server.sharedPlaces.listenerDown)
      return {
        ok: true,
        result: {
          endpoint: minted.endpoint,
          deviceId: minted.device.id,
          deviceName: minted.device.name,
          deviceToken: minted.deviceToken,
          scopes: minted.device.scopes,
        },
      }
    },
  }
}
