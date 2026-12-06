import type { StudioLocalServersMethodMap } from '../../../packages/studio-protocol/src/public'
import { isTailnetShareableUrl, listensOnLoopbackOnly } from '../../shared/browser'
import { copy } from '../../shared/copy'
import type { StudioTailnetDomain } from '../rpc/studio-tailnet'
import type { StudioLocalServers } from './local-server-domain'

// `localServers.share`: publish a server that one of this machine's chats
// linked on the tailnet, so a person viewing that chat from a paired machine
// can open it there. The request names the chat and the server's id, never a
// port. The port is read off the server this machine's own record holds for
// that chat, so nothing but a linked server can be published this way; any
// other port stays `tailnet.share`, which only BuildDog's own windows reach.
//
// A port that is already shared is answered with the link it has, and is not
// shared again: shares live in the Tailscale daemon and are read each time.
// Tailscale's own words come back when it cannot publish (it is off, signed
// out, HTTPS is off for the tailnet, every port BuildDog may use is taken).

type Request = StudioLocalServersMethodMap['localServers.share']['params']
type Result = StudioLocalServersMethodMap['localServers.share']['result']

export type LocalServerShareAnswer =
  ({ ok: true } & Result) | { ok: false; code: 'not_found' | 'invalid_params' | 'unavailable'; message: string }

export async function shareLinkedLocalServer(
  domains: { localServers: Pick<StudioLocalServers, 'list'>; tailnet: Pick<StudioTailnetDomain, 'shares' | 'share'> },
  request: Request,
): Promise<LocalServerShareAnswer> {
  const listed = await domains.localServers.list({ conversations: [request.conversation] })
  const server = listed.conversations
    .filter(
      (entry) =>
        entry.workspaceId === request.conversation.workspaceId && entry.agentId === request.conversation.agentId,
    )
    .flatMap((entry) => entry.servers)
    .find((candidate) => candidate.id === request.id)
  if (!server) return { ok: false, code: 'not_found', message: copy.server.localServerShare.notLinked }
  if (!listensOnLoopbackOnly(server.url))
    return { ok: false, code: 'invalid_params', message: copy.server.localServerShare.notLoopback }
  // Serve proxies to http://localhost:<port> and nothing else, so an address
  // it would not reach as it is (an https server, another 127.x address) is
  // refused rather than published as whatever answers on that port.
  if (!isTailnetShareableUrl(server.url))
    return { ok: false, code: 'invalid_params', message: copy.server.localServerShare.notShareable }

  const status = await domains.tailnet.shares()
  const existing = status.shares.find((share) => share.localPort === server.port)
  if (existing) return { ok: true, url: existing.url, shared: false, localPort: server.port }

  const shared = await domains.tailnet.share(server.port)
  if (!shared.ok) return { ok: false, code: 'unavailable', message: shared.message }
  if (!shared.share) return { ok: false, code: 'unavailable', message: copy.server.localServerShare.noLink }
  return { ok: true, url: shared.share.url, shared: true, localPort: server.port }
}
