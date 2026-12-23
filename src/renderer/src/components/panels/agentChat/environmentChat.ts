import { useSyncExternalStore } from 'react'

import type { StudioClient } from '../../../../../../packages/client-runtime/src/public'
import { environmentChatSourceFor, type EnvironmentChatSource } from '../../../studio/environmentChats'
import type { EnvironmentTarget } from '../../../studio/environmentStudio'
import { routeStudioClient } from '../../../../../shared/machine-studio-client'
import {
  localConversationTransport,
  studioConversationTransport,
  type ConversationTransport,
} from './conversationTransport'
import { machineRouteOfPath } from '../../../../../shared/machine-spelling'
import { studioPullRequestHost } from './pullRequestHost'
import { createStudioChatServices, createStudioConversationParts } from './studioChat'
import { installAgentInChatContainer, readyEnvironmentForSend } from '../../../studio/chatContainers'

// A chat that another environment's Studio holds, as this window's chat view
// follows and drives it: the same Studio transport the window's own chats
// use, over this window's client of that environment (`environmentStudio.ts`,
// shared with its chat source), and that environment's providers, files and
// command lists, since the chat's CLI runs there. What it may do is read off
// that environment's welcome. One transport per route and window.
//
// An SSH machine's or a WSL distribution's chat keeps its folder as this
// computer spells it (`ssh://<id>/…`, `\\wsl.localhost\<distro>\…`, or a
// drive the distribution mounts); its client respells at the edge
// (`machine-studio-client.ts`).

/** The client the window's callers read, its paths spelled as this computer spells them on a route that needs it. */
export function windowClientOfRoute(client: StudioClient, route: string): StudioClient {
  return routeStudioClient(client, route)
}

const transports = new Map<string, { source: EnvironmentChatSource; transport: ConversationTransport }>()

/** The chat transport of one environment, made on the first ask and kept with its source. */
export function environmentConversationTransport(target: EnvironmentTarget): ConversationTransport {
  const source = environmentChatSourceFor(target)
  const known = transports.get(target.route)
  if (known && known.source === source) return known.transport
  const client = async () => windowClientOfRoute(await source.client(), target.route)
  // The chat runs over there: a file attached here goes up to it, never as a path of this disk.
  const made = createStudioConversationParts(client, { filesFromThisDisk: true })
  // A message is what starts a chat's container that rests (`chatContainers.ts`).
  const parts = {
    ...made,
    send: async (input: Parameters<typeof made.send>[0]) => {
      await readyEnvironmentForSend(target.route)
      return made.send(input)
    },
  }
  const madeServices = createStudioChatServices(client, (listener) => source.watchOpen(listener))
  // A chat's own container is given an agent on another CLI from its place's cache (`chatContainers.ts`).
  const services = {
    ...madeServices,
    providers: {
      ...madeServices.providers,
      installAgent: (cli: string) => installAgentInChatContainer(target.route, cli),
    },
  }
  const transport = studioConversationTransport(() => source.welcome(), {
    label: target.name,
    route: target.route,
    parts: () => parts,
    services,
    unwatchPullRequest: async ({ key, url }) => {
      try {
        await (
          await client()
        ).request('pullRequests.unwatch', {
          conversation: { workspaceId: key.workspaceId, agentId: key.agentId },
          url,
        })
        return { ok: true }
      } catch (error) {
        return { ok: false, message: error instanceof Error ? error.message : String(error) }
      }
    },
    // Every Create PR step over there, in the chat's own checkout.
    pullRequestHost: (key) =>
      studioPullRequestHost({ workspaceId: key.workspaceId, agentId: key.agentId }, client, target.name),
  })
  transports.set(target.route, { source, transport })
  return transport
}

/**
 * The chat transport of the environment a chat is on, or null for a chat this
 * window's own Studio holds. Renders again when that environment welcomes the
 * window again, since what the chat may do is read off it.
 */
export function useEnvironmentConversationTransport(target: EnvironmentTarget | null): ConversationTransport | null {
  const route = target?.route ?? null
  const source = target ? environmentChatSourceFor(target) : null
  useSyncExternalStore(
    (listener) => (source ? source.watchOpen(listener) : () => undefined),
    () => source?.welcome() ?? null,
    () => source?.welcome() ?? null,
  )
  return target && route ? environmentConversationTransport(target) : null
}

/**
 * The transport of the chat a key names, read off its folder alone, for a
 * caller that has no record (an aux window): an SSH machine's chat keeps its
 * folder spelled `ssh://<id>/…` here, a WSL distribution's by its share.
 */
export function conversationTransportOfKey(key: { workspaceRoot: string }): ConversationTransport {
  const route = machineRouteOfPath(key.workspaceRoot)
  return route
    ? environmentConversationTransport({
        route,
        name: route.startsWith('wsl:') ? `WSL: ${route.slice('wsl:'.length)}` : route.slice('ssh:'.length),
      })
    : localConversationTransport
}
