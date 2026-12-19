// Keeps the newest model manifest this machine has seen
// (src/shared/cli-model-manifest.ts): the copy the build shipped, the copy
// saved on disk from the last fetch, and the repository's copy, asked for at
// most once an hour (once every five minutes after a failure). A copy only
// ever replaces an older one, by `updatedAt`, so a repository rolled back or a
// stale proxy cannot take models away that this machine already knows, and a
// release newer than the saved copy wins over it.
//
// Never fatal: a machine that never reaches GitHub uses what it shipped with.
import { mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'

import {
  BUNDLED_CLI_MODEL_MANIFEST,
  CLI_MODEL_MANIFEST_URL,
  newerCliModelManifest,
  parseCliModelManifest,
  type CliModelManifest,
} from '../../shared/cli-model-manifest'
import { studioPlatform } from '../../server/platform/platform'
import { managedFeedUrl, type ManagedFeedUrl } from '../../server/policy/feed-policy'

export const MODEL_MANIFEST_TTL_MS = 60 * 60 * 1_000
const MODEL_MANIFEST_RETRY_MS = 5 * 60 * 1_000
const MODEL_MANIFEST_TIMEOUT_MS = 8_000
const MODEL_MANIFEST_CACHE_FILE = 'cli-model-manifest.json'

export type ModelManifestFetch = (url: string, init: RequestInit) => Promise<Response>

export type ModelManifestClientOptions = {
  /** Where the fetched copy is kept; null keeps none. */
  cachePath: () => string | null
  url?: string
  fetcher?: ModelManifestFetch
  now?: () => number
  bundled?: CliModelManifest
  ttlMs?: number
  retryMs?: number
  timeoutMs?: number
}

export type ModelManifestClient = {
  /** The newest copy held now, without asking anyone. */
  current(): CliModelManifest
  /** The newest copy, asking the repository first when the hour is up (or `force`). */
  refresh(options?: { force?: boolean }): Promise<CliModelManifest>
}

export function createModelManifestClient(options: ModelManifestClientOptions): ModelManifestClient {
  const now = options.now ?? Date.now
  // Where to ask, decided at each ask: the shipped address, or under a
  // managed policy the mirror that it names, or nowhere when it switched
  // the manifest off (`managedFeedUrl`). A caller that passes its own
  // address, as a test does, always asks there.
  const target = (): ManagedFeedUrl =>
    options.url ? { kind: 'url', url: options.url } : managedFeedUrl('modelManifest', CLI_MODEL_MANIFEST_URL, null)
  const fetcher = options.fetcher ?? ((target, init) => globalThis.fetch(target, init))
  const ttlMs = options.ttlMs ?? MODEL_MANIFEST_TTL_MS
  const retryMs = options.retryMs ?? MODEL_MANIFEST_RETRY_MS
  const timeoutMs = options.timeoutMs ?? MODEL_MANIFEST_TIMEOUT_MS
  let held: CliModelManifest = options.bundled ?? BUNDLED_CLI_MODEL_MANIFEST
  let saved: CliModelManifest | null = null
  let diskRead: Promise<void> | null = null
  let nextAskAt = 0
  let inFlight: Promise<CliModelManifest> | null = null

  const readDisk = (): Promise<void> => {
    diskRead ??= (async () => {
      const path = options.cachePath()
      if (!path) return
      const text = await readFile(path, 'utf8').catch(() => null)
      if (text === null) return
      const parsed = parseCliModelManifest(text)
      if (!parsed.ok) return
      saved = parsed.manifest
      held = newerCliModelManifest(held, parsed.manifest) ?? held
    })()
    return diskRead
  }

  const save = async (manifest: CliModelManifest): Promise<void> => {
    const path = options.cachePath()
    if (!path) return
    const temp = `${path}.${process.pid}.tmp`
    await mkdir(dirname(path), { recursive: true })
    await writeFile(temp, `${JSON.stringify(manifest, null, 2)}\n`, 'utf8')
    await rename(temp, path)
    saved = manifest
  }

  const ask = async (url: string): Promise<CliModelManifest> => {
    await readDisk()
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), timeoutMs)
    try {
      const response = await fetcher(url, {
        method: 'GET',
        headers: { accept: 'application/json' },
        signal: controller.signal,
      })
      // not-copy: The catch below drops this error and only schedules the next ask, so no person reads it.
      if (!response.ok) throw new Error(`HTTP ${response.status}`)
      const parsed = parseCliModelManifest(await response.text())
      if (!parsed.ok) throw new Error(parsed.message)
      const newer = newerCliModelManifest(held, parsed.manifest) ?? held
      held = newer
      // Saved only when it moves the saved copy forward; an older answer is
      // dropped whole.
      if (newerCliModelManifest(saved, parsed.manifest) === parsed.manifest) {
        await save(parsed.manifest).catch(() => undefined)
      }
      nextAskAt = now() + ttlMs
    } catch {
      nextAskAt = now() + retryMs
    } finally {
      clearTimeout(timer)
    }
    return held
  }

  return {
    current: () => held,
    async refresh(refreshOptions = {}) {
      await readDisk()
      const where = target()
      // Switched off by the managed policy: the copy that shipped, or the
      // one saved before the policy arrived, is all there is.
      if (where.kind === 'off') return held
      if (!refreshOptions.force && now() < nextAskAt) return held
      inFlight ??= ask(where.url).finally(() => {
        inFlight = null
      })
      return inFlight
    },
  }
}

let shared: ModelManifestClient | null = null
// Off until the Studio's composition turns it on, so a test or a tool that
// loads this module never reaches the network by accident.
let fetchEnabled = false

/** Let this process's manifest ask the repository (the Studio's composition calls it once). */
export function enableModelManifestRefresh(): void {
  fetchEnabled = true
}

/** This process's manifest, saved beside the model catalogs. */
export function sharedModelManifest(): ModelManifestClient {
  shared ??= createModelManifestClient({
    fetcher: (target, init) =>
      // not-copy: The manifest client catches this rejection and drops it, so no person reads it.
      fetchEnabled ? globalThis.fetch(target, init) : Promise.reject(new Error('Manifest refresh is off.')),
    cachePath: () => {
      try {
        return join(studioPlatform().paths.dataDir(), MODEL_MANIFEST_CACHE_FILE)
      } catch {
        return null
      }
    },
  })
  return shared
}
