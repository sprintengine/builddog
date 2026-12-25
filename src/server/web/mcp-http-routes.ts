import type { McpHttpCreateResult } from '../../../packages/studio-protocol/src/public'
import { provesRunFile, readJson, sendJson } from './web-http'
import type { WebExtraRoute } from './web-listener'
import { copy } from '../../shared/copy'

// A token to the agents' loopback MCP endpoint, made on the machine:
//
//   POST /mcp-http/mint   { name }   for `studio-server mcp-token` (the run file's key)
//
// Making one is Studio's own desktop windows' over the protocol
// (`mcpHttp.create` is `window`-only), so an owner's web tab cannot, and a
// server with no desktop has no window. This is that server's way: like
// `studio-server pair` and `embed`, a program on this machine that read the
// run file in the owner-only data directory, sending no Origin. A request
// with an Origin is a page, and is refused.

export function createMcpHttpRoutes(options: {
  mintKey: string
  /** The gateway's own way to make one, as Settings' is. */
  create: (name: string) => Promise<McpHttpCreateResult>
}): WebExtraRoute {
  return async ({ request, response, url }) => {
    if (url.pathname !== '/mcp-http/mint' || request.method !== 'POST') return false
    if (!provesRunFile(request, options.mintKey)) {
      sendJson(response, 403, { ok: false, message: copy.server.web.mcpHttpRoutes.notAllowed })
      return true
    }
    const { name } = await readJson(request)
    if (typeof name !== 'string' || name.trim() === '') {
      sendJson(response, 400, { ok: false, message: copy.server.web.mcpHttpRoutes.nameTheClientTheToken })
      return true
    }
    const made = await options.create(name.trim())
    if (!made.ok) {
      sendJson(response, 400, { ok: false, message: made.message })
      return true
    }
    sendJson(response, 200, { ok: true, url: made.url, token: made.token, client: made.client })
    return true
  }
}
