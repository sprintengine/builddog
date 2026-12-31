// The page that a browser tab runs a chat's sealed visual in
// (`shared/sealed-visual-host.ts`). It is the same few lines for everybody and
// says nothing of this server, so it asks for no session, and a page that
// embeds a chat from elsewhere can load it too.

import { VISUAL_HOST_DOCUMENT, VISUAL_HOST_PATH, VISUAL_HOST_POLICY } from '../../shared/sealed-visual-host'
import { AUTHENTICATED_HEADERS, sendText } from './web-http'
import type { WebExtraRoute } from './web-listener'

export const visualHostRoute: WebExtraRoute = ({ request, response, url }) => {
  if (url.pathname !== VISUAL_HOST_PATH) return false
  const method = request.method ?? 'GET'
  if (method !== 'GET' && method !== 'HEAD') {
    // not-copy: An Allow header value, which the browser reads and no person does.
    sendText(response, 405, 'method_not_allowed', { Allow: 'GET, HEAD' })
    return true
  }
  const body = Buffer.from(VISUAL_HOST_DOCUMENT, 'utf8')
  response.writeHead(200, {
    ...AUTHENTICATED_HEADERS,
    'Content-Security-Policy': VISUAL_HOST_POLICY,
    // The policy blocks a visual that sends its own frame to an address, but
    // Chrome has opened a connection to that address by then. This names the
    // addresses that the page and the frames in it may connect to: none.
    'Connection-Allowlist': '()',
    'Content-Type': 'text/html; charset=utf-8',
    'Content-Length': String(body.byteLength),
    'Cache-Control': 'no-store',
  })
  response.end(method === 'HEAD' ? undefined : body)
  return true
}
