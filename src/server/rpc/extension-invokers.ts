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
    label: context.browser
      ? grant.owner
        ? copy.server.extensions.invokers.yourBrowser
        : copy.server.extensions.invokers.aBrowser(grant.name)
      : grant.owner
        ? 'you'
        : `"${grant.name}"`,
    starter: starterOfGrant(grant),
    ...(context.browser ? { noTerminals: true as const } : {}),
    connectionId: context.connectionId,
  }
}

/**
 * The connection as a surface panel judges it: `owner` for the person's own
 * clients on this machine, and any other client by its id and its name, with
 * what its grant holds now. An owner's browser tab is a client of its own,
 * named as one, holding what its grant holds.
 */
export function surfaceInvokerOfGrant(
  grant: StudioGrant,
  context: Pick<StudioRequestContext, 'browser'>,
): WorkerSurfaceInvoker {
  const grants = [...studioGrantPrincipal(grant).permissions]
  if (grant.owner && !context.browser) return { clientId: 'owner', grants }
  return {
    clientId: grant.clientId,
    deviceName: context.browser && grant.owner ? copy.server.extensions.invokers.yourBrowser : grant.name,
    grants,
  }
}

/**
 * The connection as a chat's agent surface judges a press (agent-surfaces.ts):
 * named unless it is the person's own window on this machine, and able to
 * answer only when its grant drives the chat, as sending in it would.
 */
export function agentSurfaceInvokerOfGrant(
  grant: StudioGrant,
  context: Pick<StudioRequestContext, 'browser'>,
): AgentSurfaceInvoker {
  return {
    name:
      grant.owner && !context.browser
        ? null
        : context.browser && grant.owner
          ? copy.server.extensions.invokers.yourBrowser
          : grant.name,
    mayAnswer: studioGrantAllows(grant, 'agentSurfaces.act'),
  }
}
