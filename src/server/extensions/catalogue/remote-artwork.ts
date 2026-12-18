import { isIP } from 'node:net'

import { copy } from '../../../shared/copy'
import { policyAllows } from '../../../shared/policy/policy-limits'
import { machinePolicy } from '../../policy/machine-policy'

// The pictures that catalogues name at an https address: a plugin's logo, a
// marketplace entry's icon, and the GitHub avatar of the account that
// publishes a skill source. A window used to load each one itself, which sent
// a request from the window to whatever host the catalogue named, and kept the
// window from holding a strict Content-Security-Policy. The window asks its
// own BuildDog for the picture instead (`extension.artwork`), and this is
// where that BuildDog reads it: once, kept in memory, and handed back as
// bytes that the window draws from a `data:` URL. A paired window and a web
// tab ask the same way, so every client draws the same picture.
//
// Only a picture is read. The address has to be https, with no user name or
// password in it, and not a bare IP address or a name of this machine, so the
// method cannot be used to read a service on the local network. The answer has
// to say that it is an image, and it is read to a cap.

const MAX_BYTES = 512 * 1024
const KEEP_BYTES = 8 * 1024 * 1024
const FETCH_TIMEOUT_MS = 10_000
/** A picture that could not be read is not asked for again for this long. */
const RETRY_AFTER_MS = 10 * 60_000
const MAX_REDIRECTS = 3

const IMAGE_TYPES = new Set([
  'image/png',
  'image/jpeg',
  'image/gif',
  'image/webp',
  'image/avif',
  'image/svg+xml',
  'image/x-icon',
  'image/vnd.microsoft.icon',
])

export type RemoteArtworkAnswer = { ok: true; mime: string; base64: string } | { ok: false; message: string }

export type RemoteArtwork = { image(url: string): Promise<RemoteArtworkAnswer> }

/** Whether an address may be read as artwork: https, no credentials, and a public host name. */
export function artworkAddressAllowed(url: string): URL | null {
  let parsed: URL
  try {
    parsed = new URL(url)
  } catch {
    return null
  }
  if (parsed.protocol !== 'https:' || parsed.username || parsed.password) return null
  const host = parsed.hostname.replace(/^\[|\]$/g, '').toLowerCase()
  if (!host.includes('.') || isIP(host) !== 0) return null
  if (host === 'localhost' || /\.(localhost|local|internal|lan|home\.arpa)$/u.test(host)) return null
  return parsed
}

export function createRemoteArtwork(deps: { fetch?: typeof fetch; now?: () => number } = {}): RemoteArtwork {
  const fetcher = deps.fetch ?? globalThis.fetch
  const now = deps.now ?? Date.now
  const kept = new Map<string, { mime: string; bytes: Buffer }>()
  const failed = new Map<string, { at: number; message: string }>()
  const reading = new Map<string, Promise<RemoteArtworkAnswer>>()
  let keptBytes = 0

  async function read(start: URL): Promise<{ mime: string; bytes: Buffer }> {
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS)
    try {
      let url = start
      // Redirects are followed by hand, so that each hop is held to the same rules as the first.
      for (let hop = 0; ; hop += 1) {
        const response = await fetcher(url, {
          redirect: 'manual',
          credentials: 'omit',
          cache: 'no-store',
          signal: controller.signal,
        })
        if (response.status >= 300 && response.status < 400) {
          const next = response.headers.get('location')
          const target = next && hop < MAX_REDIRECTS ? artworkAddressAllowed(new URL(next, url).toString()) : null
          if (!target) throw new Error(copy.server.extensions.catalogue.remoteArtwork.notAnImageAddress)
          url = target
          continue
        }
        if (!response.ok) throw new Error(copy.server.extensions.catalogue.remoteArtwork.answered(response.status))
        const mime = (response.headers.get('content-type') ?? '').split(';')[0]!.trim().toLowerCase()
        if (!IMAGE_TYPES.has(mime)) throw new Error(copy.server.extensions.catalogue.remoteArtwork.notAnImage)
        const declared = Number(response.headers.get('content-length') ?? '0')
        if (Number.isFinite(declared) && declared > MAX_BYTES)
          throw new Error(copy.server.extensions.catalogue.remoteArtwork.tooLarge)
        const reader = response.body?.getReader()
        const chunks: Uint8Array[] = []
        let total = 0
        for (;;) {
          if (!reader) break
          const { done, value } = await reader.read()
          if (done) break
          total += value.byteLength
          if (total > MAX_BYTES) {
            await reader.cancel().catch(() => undefined)
            throw new Error(copy.server.extensions.catalogue.remoteArtwork.tooLarge)
          }
          chunks.push(value)
        }
        return { mime, bytes: Buffer.concat(chunks) }
      }
    } finally {
      clearTimeout(timer)
    }
  }

  function keep(url: string, image: { mime: string; bytes: Buffer }): void {
    kept.set(url, image)
    keptBytes += image.bytes.byteLength
    // The oldest go first once the kept pictures pass their budget.
    for (const [key, old] of kept) {
      if (keptBytes <= KEEP_BYTES) break
      kept.delete(key)
      keptBytes -= old.bytes.byteLength
    }
  }

  return {
    image(url) {
      // The managed policy may switch these downloads off, and then each
      // entry wears its initials (docs/managed-policy.md).
      if (!policyAllows(machinePolicy(), 'catalogueImages'))
        return Promise.resolve({ ok: false, message: copy.server.extensions.catalogue.remoteArtwork.switchedOff })
      const parsed = artworkAddressAllowed(url)
      if (!parsed)
        return Promise.resolve({ ok: false, message: copy.server.extensions.catalogue.remoteArtwork.notAnImageAddress })
      const key = parsed.toString()
      const hit = kept.get(key)
      if (hit) return Promise.resolve({ ok: true, mime: hit.mime, base64: hit.bytes.toString('base64') })
      const miss = failed.get(key)
      if (miss && now() - miss.at < RETRY_AFTER_MS) return Promise.resolve({ ok: false, message: miss.message })
      const pending = reading.get(key)
      if (pending) return pending
      const answer = read(parsed)
        .then((image): RemoteArtworkAnswer => {
          failed.delete(key)
          keep(key, image)
          return { ok: true, mime: image.mime, base64: image.bytes.toString('base64') }
        })
        .catch((error: unknown): RemoteArtworkAnswer => {
          const message =
            error instanceof Error && error.name !== 'AbortError'
              ? error.message
              : copy.server.extensions.catalogue.remoteArtwork.couldNotRead
          failed.set(key, { at: now(), message })
          return { ok: false, message }
        })
        .finally(() => reading.delete(key))
      reading.set(key, answer)
      return answer
    },
  }
}
