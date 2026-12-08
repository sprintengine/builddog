import { studioGrantAllows, studioGrantPrincipal, type StudioGrant } from '../../../packages/studio-protocol/src/public'
import { copy } from '../../shared/copy'
import type { ExtensionInvoker } from '../../main/module-host/extension-invocation'
import type { AgentStarter } from '../../shared/agent-state'
import type { WorkerSurfaceInvoker } from '../extensions/workers/worker-protocol'
import type { AgentSurfaceInvoker } from '../agent-surfaces/agent-surfaces'
import type { StudioRequestContext } from './studio-rpc-types'

// Who a Studio connection is to an extension, built from its grant as it
// stands, each time it calls: as the extension's host calls are judged
// (`ExtensionInvoker`), and as a surface panel judges an action
// (`SurfaceInvoker`). Never from anything the client says about itself.

/** Who a connection is, as an agent it starts keeps it: the person, or that client. */
export function starterOfGrant(grant: StudioGrant): AgentStarter {
  return grant.owner ? { kind: 'person' } : { kind: 'client', clientId: grant.clientId }
}

/** The connection as the extension's host calls are judged while they serve it. */
export function extensionInvokerOfGrant(
  grant: StudioGrant,
  context: Pick<StudioRequestContext, 'connectionId' | 'browser'>,
): ExtensionInvoker {
  return {
    principal: studioGrantPrincipal(grant),
    permissionCeiling: grant.ceiling,
    label: copy.server.studioRpcRouter.extensionInvoker(context.browser === true, grant.owner, grant.name),
    starter: starterOfGrant(grant),
    connectionId: context.connectionId,
  }
}

/**
 * The connection as a surface panel judges it: `owner` for any client that
 * holds the owner's grant, whatever kind of client it is (a desktop window, a
 * browser tab, the owner's own paired machine), and any other client by its id
 * and its name, with what its grant holds now.
 */
export function surfaceInvokerOfGrant(grant: StudioGrant): WorkerSurfaceInvoker {
  const grants = [...studioGrantPrincipal(grant).permissions]
  if (grant.owner) return { clientId: 'owner', grants }
  return { clientId: grant.clientId, deviceName: grant.name, grants }
}

/**
 * The connection as a chat's agent surface judges a press (agent-surfaces.ts):
 * named unless it holds the owner's grant, whatever kind of client it is, as a
 * surface panel judges it, and able to answer only when its grant drives the
 * chat, as sending in it would.
 */
export function agentSurfaceInvokerOfGrant(grant: StudioGrant): AgentSurfaceInvoker {
  return {
    name: grant.owner ? null : grant.name,
    mayAnswer: studioGrantAllows(grant, 'agentSurfaces.act'),
  }
}
