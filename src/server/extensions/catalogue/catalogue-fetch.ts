import { readFile, stat } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'

import {
  fetchGitCommit,
  runGit,
  type FetchedCommit,
  type GitOptions,
} from '../../../../packages/extension-sdk/src/git-source'
import { readStudioEnv } from '../../../shared/studio-env'
import { isRecord } from '../../../shared/records'
import { copy } from '../../../shared/copy'
import { policyAllowsFeedOverrides } from '../../../shared/policy/policy-limits'
import { managedFeedUrl } from '../../policy/feed-policy'
import { machinePolicy } from '../../policy/machine-policy'

// Where Studio reads its catalogues and the lists beside them, and how. The
// official and community catalogues, the owner records, the release lock and
// the kill list are JSON files in Studio's public catalogue repository, read
// over HTTPS. A catalogue the person added is a git repository holding
// `catalogue.json` at its root, read at its `main` branch with system git
// (so a private one reachable over SSH works too).

/** The one place Studio's catalogue addresses live. */
export const EXTENSION_CATALOGUE_BASE = 'https://raw.githubusercontent.com/sprintengine/extensions/main'

export type CatalogueUrls = {
  /** The folder the files are in: catalogue images are relative to it. */
  base: string
  official: string
  community: string
  owners: string
  releaseLock: string
  killList: string
}

/** The file an added catalogue's repository holds at its root. */
export const ADDED_CATALOGUE_FILENAME = 'catalogue.json'

/**
 * Studio's catalogue addresses. `BUILDDOG_EXTENSION_CATALOGUE_BASE` moves
 * them to another folder (a `file://` folder or a local server) for a
 * development Studio and end-to-end tests, as `BUILDDOG_USER_EXTENSION_ROOT`
 * moves the install folder.
 */
export function extensionCatalogueUrls(base: string = defaultBase()): CatalogueUrls {
  const root = base.replace(/\/+$/, '')
  return {
    base: root,
    official: `${root}/official.json`,
    community: `${root}/community.json`,
    owners: `${root}/owners.json`,
    releaseLock: `${root}/release-lock.json`,
    killList: `${root}/kill-list.json`,
  }
}

// Under a managed policy the variable is ignored, and the policy's mirror is
// read instead when it names one (`managedFeedUrl`). A policy that switches
// the catalogue off leaves the shipped address here, and the catalogue
// refuses to fetch it (`createExtensionCatalogue`).
function defaultBase(): string {
  const chosen = managedFeedUrl(
    'extensionCatalogue',
    EXTENSION_CATALOGUE_BASE,
    readStudioEnv('BUILDDOG_EXTENSION_CATALOGUE_BASE'),
  )
  return chosen.kind === 'url' ? chosen.url : EXTENSION_CATALOGUE_BASE
}

/**
 * Whether git may read `file://` URLs and local paths: only when the
 * catalogue addresses were moved for a development Studio or a test
 * (`BUILDDOG_EXTENSION_GIT_FILE_URLS=1`). A shipped Studio reads HTTPS and SSH only.
 */
export function defaultGitOptions(): GitOptions {
  // A managed machine never reads local catalogues, whatever its environment says.
  if (!policyAllowsFeedOverrides(machinePolicy())) return {}
  return readStudioEnv('BUILDDOG_EXTENSION_GIT_FILE_URLS') === '1' ? { allowFileUrls: true } : {}
}

/** The most that one catalogue file may hold. */
export const MAX_JSON_BYTES = 16 * 1024 * 1024
const FETCH_TIMEOUT_MS = 30_000

const isLoopback = (host: string) => host === 'localhost' || host === '127.0.0.1' || host === '[::1]'

/** The slice of `fetch` that a download uses: Node's own, or Electron's `net.fetch`. */
export type FetchLike = (url: string, init: RequestInit) => Promise<Response>

/**
 * How a catalogue file is read: `readPublicFile` here, or, on the desktop's
 * server, a request to the desktop shell, which downloads it with Electron's
 * network stack. That stack follows the system's proxy settings and trusts
 * the system's certificates, and Node's `fetch` does neither.
 */
export type PublicFileReader = (url: string, maxBytes: number, tooLarge: string) => Promise<Buffer>

/**
 * GET one public file with a timeout, no cookies and no identifiers, read to
 * at most `maxBytes`: the body is read as it arrives, counted as decoded
 * bytes (a compressed body is held to what it expands to), and the download
 * is cancelled the moment it passes the limit. HTTPS; plain HTTP only to this
 * machine, and `file://` only for a moved base.
 */
export async function readPublicFile(
  url: string,
  maxBytes: number,
  tooLarge: string,
  fetchFile: FetchLike = fetch,
): Promise<Buffer> {
  const parsed = new URL(url)
  if (parsed.protocol === 'file:') {
    const path = fileURLToPath(parsed)
    if ((await stat(path)).size > maxBytes) throw new Error(tooLarge)
    return readFile(path)
  }
  if (parsed.protocol !== 'https:' && !(parsed.protocol === 'http:' && isLoopback(parsed.hostname)))
    throw new Error(copy.server.extensions.catalogue.catalogueFetch.isNotAnHttpsAddress(url))
  const controller = new AbortController()
  const timer = setTimeout(
    () => controller.abort(new Error(copy.server.extensions.catalogue.catalogueFetch.tookTooLongToAnswer(url))),
    FETCH_TIMEOUT_MS,
  )
  try {
    const response = await fetchFile(url, {
      cache: 'no-store',
      credentials: 'omit',
      redirect: 'error',
      signal: controller.signal,
    }).catch((error: unknown) => {
      throw controller.signal.aborted ? error : unreachable(parsed.host, error)
    })
    if (!response.ok)
      throw new Error(copy.server.extensions.catalogue.catalogueFetch.answeredHTTP(url, response.status))
    const declared = Number(response.headers.get('content-length') ?? '0')
    if (Number.isFinite(declared) && declared > maxBytes) {
      controller.abort()
      throw new Error(tooLarge)
    }
    const reader = response.body?.getReader()
    if (!reader) return Buffer.alloc(0)
    const chunks: Uint8Array[] = []
    let total = 0
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      total += value.byteLength
      if (total > maxBytes) {
        await reader.cancel().catch(() => undefined)
        controller.abort()
        throw new Error(tooLarge)
      }
      chunks.push(value)
    }
    return Buffer.concat(chunks, total)
  } finally {
    clearTimeout(timer)
  }
}

const CERTIFICATE_CODES = new Set([
  'SELF_SIGNED_CERT_IN_CHAIN',
  'DEPTH_ZERO_SELF_SIGNED_CERT',
  'UNABLE_TO_GET_ISSUER_CERT_LOCALLY',
  'UNABLE_TO_VERIFY_LEAF_SIGNATURE',
  'CERT_UNTRUSTED',
])

/**
 * `fetch` rejects with a bare "fetch failed" and keeps the reason in `cause`,
 * so the person would see nothing they can act on. This names the host and
 * the reason (a name that does not resolve, a refused proxy, a certificate
 * that the machine does not trust).
 */
export function unreachable(host: string, error: unknown): Error {
  if (!(error instanceof Error)) return new Error(String(error))
  type Reason = { code?: unknown; message?: unknown; errors?: unknown }
  const cause = error.cause as Reason | undefined
  const fetchCopy = copy.server.extensions.catalogue.catalogueFetch
  // Electron's `net.fetch` carries no cause: its message is the network
  // error's own name, such as `net::ERR_PROXY_CONNECTION_FAILED`.
  if ((!cause || typeof cause !== 'object') && error.message.startsWith('net::'))
    return new Error(fetchCopy.couldNotReach(host, error.message), { cause: error })
  if (!cause || typeof cause !== 'object') return error
  // A host with several addresses fails with one reason for each address.
  const reason = Array.isArray(cause.errors) && cause.errors.length > 0 ? (cause.errors[0] as Reason) : cause
  const code = typeof reason.code === 'string' ? reason.code : ''
  const said = typeof reason.message === 'string' && reason.message ? reason.message : code
  if (!said) return error
  return new Error(
    CERTIFICATE_CODES.has(code) ? fetchCopy.untrustedCertificate(host, said) : fetchCopy.couldNotReach(host, said),
    { cause: error },
  )
}

/**
 * The shell's answer to the server's `SHELL_METHODS.readPublicFile`: one HTTPS
 * file, downloaded with the shell's `fetchFile` (Electron's `net.fetch`) and
 * held to the same cap. The request is checked for shape, because the server
 * is a peer whose frames are read, not trusted to be well formed.
 */
export async function answerPublicFileRead(params: unknown, fetchFile: FetchLike): Promise<Uint8Array> {
  const request = isRecord(params) ? params : {}
  const { url, maxBytes, tooLarge } = request
  if (typeof url !== 'string' || typeof tooLarge !== 'string' || typeof maxBytes !== 'number')
    // not-copy: Only a server that breaks its own control protocol sends this.
    throw new Error('A file to read names its address, its size limit and what to say when it is larger.')
  if (!Number.isInteger(maxBytes) || maxBytes < 1 || maxBytes > MAX_JSON_BYTES)
    // not-copy: Only a server that breaks its own control protocol sends this.
    throw new Error(`A file to read is held to at most ${MAX_JSON_BYTES} bytes.`)
  // HTTPS only: what the server reads on this machine, it reads itself.
  if (!URL.canParse(url) || new URL(url).protocol !== 'https:')
    throw new Error(copy.server.extensions.catalogue.catalogueFetch.isNotAnHttpsAddress(url))
  return new Uint8Array(await readPublicFile(url, maxBytes, tooLarge, fetchFile))
}

/** GET one public JSON file, capped (`readPublicFile`). */
export async function fetchCatalogueJson(
  url: string,
  maxBytes = MAX_JSON_BYTES,
  read: PublicFileReader = readPublicFile,
): Promise<unknown> {
  const text = (
    await read(url, maxBytes, copy.server.extensions.catalogue.catalogueFetch.isLargerThanBuildDogReads2(url))
  ).toString('utf8')
  try {
    return JSON.parse(text) as unknown
  } catch (error) {
    throw new Error(
      copy.server.extensions.catalogue.catalogueFetch.isNotJSON(
        url,
        error instanceof Error ? error.message : String(error),
      ),
    )
  }
}

/** The bytes of one file at a URL (a catalogue image), capped (`readPublicFile`). */
export function fetchCatalogueBytes(
  url: string,
  maxBytes: number,
  read: PublicFileReader = readPublicFile,
): Promise<Buffer> {
  return read(url, maxBytes, copy.server.extensions.catalogue.catalogueFetch.theImageIsLargerThan)
}

/** One file of a fetched repository at its commit, capped. */
export async function readFetchedFile(
  fetched: Pick<FetchedCommit, 'repository' | 'commit'>,
  path: string,
  maxBytes: number,
  options: GitOptions,
): Promise<Buffer> {
  const listing = (
    await runGit(['ls-tree', '--full-tree', '-l', '-z', fetched.commit, '--', path], {
      ...options,
      cwd: fetched.repository,
    })
  ).toString('utf8')
  const match = /^100(?:644|755) blob ([0-9a-f]{40}) +(\d+)\t/.exec(listing)
  if (!match) throw new Error(copy.server.extensions.catalogue.catalogueFetch.theRepositoryHoldsNoAt(path))
  if (Number(match[2]) > maxBytes)
    throw new Error(copy.server.extensions.catalogue.catalogueFetch.isLargerThanBuildDogReads(path))
  return runGit(['cat-file', 'blob', match[1]!], {
    ...options,
    cwd: fetched.repository,
    maxBytes: maxBytes + 1024,
  })
}

/**
 * An added catalogue's repository at its `main` branch, and its index parsed
 * as JSON. The repository is kept (until `dispose`), so the catalogue's
 * images are read from the same commit without fetching again.
 */
export async function fetchGitCatalogue(
  url: string,
  options: GitOptions,
): Promise<{ raw: unknown; fetched: FetchedCommit }> {
  const fetched = await fetchGitCommit({ url, ref: 'main', ...options })
  try {
    const bytes = await readFetchedFile(fetched, ADDED_CATALOGUE_FILENAME, MAX_JSON_BYTES, options)
    try {
      return { raw: JSON.parse(bytes.toString('utf8')) as unknown, fetched }
    } catch (error) {
      throw new Error(
        copy.server.extensions.catalogue.catalogueFetch.isNotJSON2(
          ADDED_CATALOGUE_FILENAME,
          error instanceof Error ? error.message : String(error),
        ),
      )
    }
  } catch (error) {
    await fetched.dispose()
    throw error
  }
}
