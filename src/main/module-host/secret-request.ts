// One https request made with a secret that the caller is never given: what
// an extension's `fetchWithSecret` (module-secrets.ts) and a chat's
// `secret.fetch` (server/agent-secrets) share, so that the rules cannot drift
// apart. The secret goes only to the origins it was saved for, over https, in
// the place that the request names. Redirects are refused, the answer is
// bounded (broker-http.ts), and every spelling of the secret is taken out of
// it.

import type { ModuleSecretFetchInit, ModuleSecretFetchResult } from '../../shared/modules/brokers'
import { copy } from '../../shared/copy'
import { brokerRequest, brokerTimeout, redactSecret, type BrokerFetch } from './broker-http'

const METHODS = new Set(['GET', 'HEAD', 'POST', 'PUT', 'PATCH', 'DELETE'])
// RFC 9110 token characters: what a header name may be made of.
const HEADER_NAME_PATTERN = /^[A-Za-z0-9!#$%&'*+.^_`|~-]+$/
// Control characters other than tab end a header value early or smuggle a new
// header in; a value holding one is refused rather than repaired.
// eslint-disable-next-line no-control-regex
export const HEADER_VALUE_UNSAFE = /[\u0000-\u0008\u000a-\u001f\u007f]/

/** An https origin as the allow-list holds it (`https://host[:port]`), or null. */
export function normalizeAllowedOrigin(value: unknown): string | null {
  if (typeof value !== 'string') return null
  let url: URL
  try {
    url = new URL(value.trim())
  } catch {
    return null
  }
  if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash) return null
  if (url.pathname !== '/' && url.pathname !== '') return null
  return url.origin
}

/** The address a request names, or why a secret may not go there. */
export function secretRequestTarget(url: string): URL | string {
  let target: URL
  try {
    target = new URL(url)
  } catch {
    return copy.main.moduleHost.moduleSecrets.theRequestURLIsNot
  }
  if (target.protocol !== 'https:') return copy.main.moduleHost.moduleSecrets.aSecretIsOnlyEver
  if (target.username || target.password) return copy.main.moduleHost.moduleSecrets.theRequestURLMayNot
  return target
}

/**
 * Every spelling a secret may come back in: as itself, percent-encoded,
 * form-encoded as `searchParams` writes a query placement (a space as `+`,
 * `~!'()` escaped), and as JSON writes it inside a string. Longest first, so
 * that a spelling that holds another goes whole.
 */
export function secretSpellings(secret: string): string[] {
  const spellings = [
    secret,
    encodeURIComponent(secret.toWellFormed()),
    new URLSearchParams([['', secret]]).toString().slice(1),
    JSON.stringify(secret).slice(1, -1),
  ]
  return [...new Set(spellings)].filter(Boolean).sort((a, b) => b.length - a.length)
}

/** Send one checked request with the secret in its place, and hand back the answer without it. */
export async function sendWithSecret(
  fetchImpl: BrokerFetch,
  stored: { name: string; value: string; allowedOrigins: readonly string[] },
  target: URL,
  request: SecretRequest,
  maxBytes: number,
): Promise<ModuleSecretFetchResult> {
  if (!stored.allowedOrigins.includes(target.origin)) {
    return {
      ok: false,
      code: 'origin_not_allowed',
      message: copy.main.moduleHost.moduleSecrets.secretMayNotBeSent(
        stored.name,
        target.origin,
        stored.allowedOrigins.join(', '),
      ),
    }
  }
  const secret = stored.value
  const url = new URL(target)
  const headers = { ...request.headers }
  if ('header' in request.placement) {
    const placementHeader = request.placement.header.toLowerCase()
    // The secret's header is the host's: a caller's header of the same name
    // (any case) would be sent beside it or instead of it.
    for (const key of Object.keys(headers)) {
      if (key.toLowerCase() === placementHeader) delete headers[key]
    }
    const scheme = request.placement.scheme ?? ''
    headers[request.placement.header] = scheme ? `${scheme} ${secret}` : secret
  } else {
    url.searchParams.set(request.placement.query, secret)
  }

  const outcome = await brokerRequest(
    fetchImpl,
    url.toString(),
    { method: request.method, headers, ...(request.body !== undefined ? { body: request.body } : {}) },
    { timeoutMs: request.timeoutMs, maxBytes, label: target.origin },
  )
  if (!outcome.ok) return { ok: false, code: 'network_error', message: outcome.message }

  const spellings = secretSpellings(secret)
  const scrub = (text: string): string => spellings.reduce(redactSecret, text)
  const responseHeaders: Record<string, string> = {}
  for (const [key, value] of Object.entries(outcome.response.headers)) {
    // A cookie the service sets is a session credential of its own; the host
    // holds the key so the caller does not hold its sessions either.
    if (key === 'set-cookie') continue
    responseHeaders[key] = scrub(value)
  }
  return {
    ok: true,
    status: outcome.response.status,
    headers: responseHeaders,
    body: scrub(outcome.response.body),
  }
}

export type SecretRequest = {
  method: string
  headers: Record<string, string>
  body?: string
  placement: { header: string; scheme?: 'Bearer' | 'token' | 'Basic' | '' } | { query: string }
  timeoutMs: number
}

/** A request's shape, checked: one that the caller got wrong is a TypeError that names the mistake. */
export function normalizeSecretRequest(init: ModuleSecretFetchInit): SecretRequest {
  if (typeof init !== 'object' || init === null)
    throw new TypeError(copy.main.moduleHost.moduleSecrets.fetchWithSecretNeedsAnInitWith)
  const method = (init.method ?? 'GET').toUpperCase()
  if (!METHODS.has(method))
    throw new TypeError(copy.main.moduleHost.moduleSecrets.methodIsNotOneFetchWithSecret(init.method))

  const headers: Record<string, string> = {}
  if (init.headers !== undefined) {
    if (typeof init.headers !== 'object' || init.headers === null)
      throw new TypeError(copy.main.moduleHost.moduleSecrets.headersMustBeAnObject)
    for (const [name, value] of Object.entries(init.headers)) {
      if (!HEADER_NAME_PATTERN.test(name))
        throw new TypeError(copy.main.moduleHost.moduleSecrets.isNotAValidHeader(name))
      if (typeof value !== 'string' || HEADER_VALUE_UNSAFE.test(value)) {
        throw new TypeError(copy.main.moduleHost.moduleSecrets.headerNeedsAStringValue(name))
      }
      headers[name] = value
    }
  }

  if (init.body !== undefined && typeof init.body !== 'string')
    throw new TypeError(copy.main.moduleHost.moduleSecrets.bodyMustBeAString)
  if (init.body !== undefined && (method === 'GET' || method === 'HEAD')) {
    throw new TypeError(copy.main.moduleHost.moduleSecrets.aRequestCarriesNoBody(method))
  }

  const placement = init.placement as SecretRequest['placement'] | undefined
  if (typeof placement !== 'object' || placement === null) {
    throw new TypeError(copy.main.moduleHost.moduleSecrets.fetchWithSecretNeedsAPlacementHeader)
  }
  let normalizedPlacement: SecretRequest['placement']
  if ('header' in placement) {
    if (typeof placement.header !== 'string' || !HEADER_NAME_PATTERN.test(placement.header)) {
      throw new TypeError(copy.main.moduleHost.moduleSecrets.placementHeaderMustBeA)
    }
    const scheme = placement.scheme ?? ''
    if (scheme !== '' && scheme !== 'Bearer' && scheme !== 'token' && scheme !== 'Basic') {
      throw new TypeError(copy.main.moduleHost.moduleSecrets.placementSchemeMustBeBearer)
    }
    normalizedPlacement = { header: placement.header, scheme }
  } else if ('query' in placement) {
    if (typeof placement.query !== 'string' || placement.query.trim() === '') {
      throw new TypeError(copy.main.moduleHost.moduleSecrets.placementQueryMustNameA)
    }
    normalizedPlacement = { query: placement.query }
  } else {
    throw new TypeError(copy.main.moduleHost.moduleSecrets.fetchWithSecretNeedsAPlacementHeader)
  }

  return {
    method,
    headers,
    ...(init.body !== undefined ? { body: init.body } : {}),
    placement: normalizedPlacement,
    timeoutMs: brokerTimeout(init.timeoutMs),
  }
}
