import { request } from 'node:http'

import { copy } from '../shared/copy'

// Finishing an MCP server's sign-in from another device. The CLI that runs the
// chat listens for the sign-in's return on its own machine's loopback, so a
// browser on another device ends on an address that does not load there. The
// person pastes that address back, and the machine that runs the chat requests
// it here, as its own browser would have.
//
// The pasted text comes from another device, so it chooses nothing about where
// the request goes. It has to match the return address that the sign-in itself
// named (loopback, port, path and state), and the request is made to that
// address with only the pasted query. The query holds the sign-in's code: it is
// never logged and never repeated in a message.

const LOOPBACK = new Set(['localhost', '127.0.0.1', '[::1]'])
const MAX_ADDRESS_CHARS = 8_192
const REQUEST_TIMEOUT_MS = 20_000

/** Where a sign-in that this machine started returns to, as its own address says. */
export type McpSignInReturn = { address: string; state: string }

function parsed(text: string): URL | null {
  try {
    return new URL(text)
  } catch {
    return null
  }
}

/** A plain http address on this machine's loopback, with no user name in it. */
function onLoopback(url: URL | null): url is URL {
  return url !== null && url.protocol === 'http:' && LOOPBACK.has(url.hostname) && !url.username && !url.password
}

/**
 * The return that the page at `authUrl` leads to, or null when a pasted address
 * could not be checked against it: it is not on loopback, or carries no state.
 *
 * The MCP server chooses the page's address, and the CLI adds its own return
 * and state to it. A server can put a pair of its own there first, which names
 * any port on this machine. So each has to be there exactly once: with two,
 * nothing says which one is the CLI's. An address with a fragment is refused
 * too, since the CLI's pair could be in the fragment and the server's in the query.
 */
export function mcpSignInReturnOf(authUrl: string): McpSignInReturn | null {
  const asked = authUrl.includes('#') ? undefined : parsed(authUrl)?.searchParams
  const [state, ...otherStates] = asked?.getAll('state') ?? []
  const [redirect, ...otherRedirects] = asked?.getAll('redirect_uri') ?? []
  if (otherStates.length > 0 || otherRedirects.length > 0) return null
  const address = parsed(redirect ?? '')
  return state && onLoopback(address) ? { address: address.href, state } : null
}

/** The address to request for what was pasted, or null when it is not this sign-in's return. */
export function mcpSignInRequestFor(expected: McpSignInReturn, pasted: string): URL | null {
  if (pasted.length > MAX_ADDRESS_CHARS) return null
  const given = parsed(pasted.trim())
  const own = new URL(expected.address)
  if (!onLoopback(given) || given.port !== own.port || given.pathname !== own.pathname) return null
  const states = given.searchParams.getAll('state')
  if (states.length !== 1 || states[0] !== expected.state) return null
  if (!given.searchParams.has('code') && !given.searchParams.has('error')) return null
  own.search = given.search
  own.hash = ''
  return own
}

/**
 * Request the return address, as the browser would have. `waiting` is false
 * when nothing listens there any more, so the sign-in has to be started again.
 * A redirect is the CLI's own page for a browser to show, and is not followed.
 */
export function requestMcpSignInReturn(
  url: URL,
  timeoutMs = REQUEST_TIMEOUT_MS,
): Promise<{ ok: true } | { ok: false; message: string; waiting: boolean }> {
  const words = copy.main.mcpSignInReturn
  return new Promise((resolve) => {
    const asking = request(url, { method: 'GET', agent: false, signal: AbortSignal.timeout(timeoutMs) }, (answer) => {
      const status = answer.statusCode ?? 0
      answer.destroy()
      resolve(status >= 200 && status < 400 ? { ok: true } : { ok: false, message: words.refused, waiting: true })
    })
    asking.on('error', () => resolve({ ok: false, message: words.notWaiting, waiting: false }))
    asking.end()
  })
}
