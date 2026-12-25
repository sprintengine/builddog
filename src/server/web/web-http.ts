import type { IncomingMessage, ServerResponse } from 'node:http'

import { secretsMatch } from '../../main/automation/tailnet/secret-hash'
import { isRecord } from '../../shared/records'

// The headers the web listener answers with, and the cookies it reads (phase 9
// spec, 6.3 and 6.4; decision R20).
//
// The app page carries a Content-Security-Policy. Transcripts are
// agent-written; the policy is the second line behind `react-markdown`
// rendering no raw HTML. The desktop windows carry a policy of their own
// (src/shared/app-window-csp.ts), which a corporate security review asks for.
// It replaced the earlier ruling that a `file://` window needed none (owner
// ruling 2026-09-27).

type CspInput = {
  /** The origin the page was served from, for `connect-src` (explicit for older WebKit). */
  origin: string
  /** Who may frame the page: nobody, unless it is an embed with registered origins. */
  frameAncestors?: readonly string[]
}

/** The policy for the app page, the pairing page and the embed page. */
export function contentSecurityPolicy(input: CspInput): string {
  const url = new URL(input.origin)
  const socket = `${url.protocol === 'https:' ? 'wss:' : 'ws:'}//${url.host}`
  // A preview is on the same host and a port of its own (spec 3.6), framed by
  // the preview pane; nothing else is framed but sandboxed `blob:` documents and
  // extensions' frames, which this origin serves (`/ext-frame/<hash>`).
  const previews = `${url.protocol}//${url.hostname}:*`
  const ancestors = input.frameAncestors && input.frameAncestors.length > 0 ? input.frameAncestors.join(' ') : "'none'"
  return [
    "default-src 'self'",
    // The syntax highlighter compiles the regular expression engine that ships
    // with it as WebAssembly. This allows that and nothing like `eval`.
    "script-src 'self' 'wasm-unsafe-eval'",
    // Monaco and React's style props write inline styles.
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob:",
    "font-src 'self' data:",
    // A video or a sound that a chat plays, once its bytes are here.
    "media-src 'self' blob:",
    `connect-src 'self' ${socket}`,
    "worker-src 'self' blob:",
    `frame-src 'self' blob: ${previews}`,
    `frame-ancestors ${ancestors}`,
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'self'",
    "manifest-src 'self'",
  ].join('; ')
}

/** The headers every page the listener renders carries. */
export function pageHeaders(input: CspInput): Record<string, string> {
  const framed = input.frameAncestors && input.frameAncestors.length > 0
  return {
    'Content-Security-Policy': contentSecurityPolicy(input),
    ...(framed ? {} : { 'X-Frame-Options': 'DENY' }),
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'no-referrer',
    'Cross-Origin-Opener-Policy': 'same-origin',
    'Cross-Origin-Resource-Policy': 'same-origin',
    // The page may ask for the microphone, for dictation; frames from elsewhere may not.
    'Permissions-Policy': 'camera=(), geolocation=(), microphone=(self)',
    'Cache-Control': 'no-store',
  }
}

/** The headers every authenticated, non-page response carries (bytes, JSON). */
export const AUTHENTICATED_HEADERS: Readonly<Record<string, string>> = {
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  // A preview's page is the same site as Studio: it must not be able to embed
  // what Studio answers to the person's cookie as an image or a script.
  'Cross-Origin-Resource-Policy': 'same-origin',
}

/** Every `name=value` pair a request's cookies carry, in order, duplicates kept. */
function parseCookies(header: string | undefined): Array<[string, string]> {
  if (!header) return []
  const pairs: Array<[string, string]> = []
  for (const part of header.split(';')) {
    const at = part.indexOf('=')
    if (at <= 0) continue
    const name = part.slice(0, at).trim()
    let value = part.slice(at + 1).trim()
    if (value.startsWith('"') && value.endsWith('"') && value.length >= 2) value = value.slice(1, -1)
    if (name) pairs.push([name, value])
  }
  return pairs
}

/** Every value of one cookie a request carries. A page on another local port can add its own. */
export function cookieValues(request: IncomingMessage, name: string): string[] {
  return parseCookies(request.headers.cookie)
    .filter(([key]) => key === name)
    .map(([, value]) => value)
    .filter((value) => value.length > 0 && value.length <= 256)
}

type CookieOptions = {
  /** Set on HTTPS, and on `http://localhost`, where current browsers accept it. */
  secure: boolean
  maxAgeSeconds?: number
}

/** A session-style cookie: `HttpOnly`, `SameSite=Strict`, no `Domain`. */
export function serializeCookie(name: string, value: string, options: CookieOptions): string {
  // not-copy: The attributes of a Set-Cookie header, which the browser reads and no person does.
  return [
    `${name}=${value}`,
    'Path=/',
    'HttpOnly',
    'SameSite=Strict',
    ...(options.secure ? ['Secure'] : []),
    ...(options.maxAgeSeconds !== undefined ? [`Max-Age=${Math.max(0, Math.floor(options.maxAgeSeconds))}`] : []),
  ].join('; ')
}

export function sendJson(
  response: ServerResponse,
  status: number,
  body: unknown,
  headers: Record<string, string> = {},
): void {
  const text = JSON.stringify(body)
  response.writeHead(status, {
    ...AUTHENTICATED_HEADERS,
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': String(Buffer.byteLength(text)),
    'Cache-Control': 'no-store',
    ...headers,
  })
  response.end(text)
}

export function sendText(
  response: ServerResponse,
  status: number,
  text: string,
  headers: Record<string, string> = {},
): void {
  response.writeHead(status, {
    ...AUTHENTICATED_HEADERS,
    'Content-Type': 'text/plain; charset=utf-8',
    'Content-Length': String(Buffer.byteLength(text)),
    'Cache-Control': 'no-store',
    ...headers,
  })
  response.end(text)
}

/**
 * Whether a request is a program's that read the run file (`studio-server
 * pair`, `embed` and `mcp-token`): it carries the file's key and, unlike a
 * page, no `Origin`.
 */
export function provesRunFile(request: IncomingMessage, mintKey: string): boolean {
  const presented = /^Bearer (.+)$/u.exec(request.headers.authorization ?? '')?.[1] ?? ''
  return request.headers.origin === undefined && secretsMatch(presented, mintKey)
}

const MAX_JSON_BODY_BYTES = 16 * 1024

/** A small request body as a JSON object; empty when it is too large or is not one, as if nothing was sent. */
export async function readJson(request: IncomingMessage): Promise<Record<string, unknown>> {
  try {
    const value: unknown = JSON.parse((await readBody(request, MAX_JSON_BODY_BYTES)).toString('utf8'))
    return isRecord(value) ? value : {}
  } catch {
    return {}
  }
}

/** Read a small request body, refusing anything larger than `limit` bytes. */
function readBody(request: IncomingMessage, limit: number): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = []
    let size = 0
    request.on('data', (chunk: Buffer) => {
      size += chunk.length
      if (size > limit) {
        // not-copy: The one caller catches this and reads it as an empty body.
        reject(new Error('Request body too large.'))
        request.destroy()
        return
      }
      chunks.push(chunk)
    })
    request.on('end', () => resolve(Buffer.concat(chunks)))
    request.on('error', reject)
  })
}
