import { createHash } from 'crypto'
import { existsSync, lstatSync, readFileSync } from 'fs'
import { join } from 'path'

import {
  buildSurfaceModules,
  formatSourceProblem,
  transpileExtensionSource,
  type SourceProblem,
  type SurfaceModule,
  type SurfaceModuleGraph,
} from '../../../packages/extension-sdk/src/source-modules'

import type {
  ExtensionContributionsResult,
  StudioExtensionSurfacePoint,
  ThirdPartyRendererEntryView,
} from '../../../packages/studio-protocol/src/public'
import { copy } from '../../shared/copy'
import { errorMessage } from '../../shared/errors'
import { createBoundedCache } from './bounded-cache'
import { EXTENSION_SURFACE_POINTS } from '../../shared/modules/third-party-manifest'
import { resolveContainedEntry, sanitizeEntryMessage } from './entry-containment'
import { isExtensionRunnable } from './module-signature'
import type { InstalledModule } from './user-module-registry'

// What an approved extension adds to a client, and the code its surfaces are
// drawn from. Clients register its commands, menus, top bar items, panels,
// doors and settings sections from its extension.json alone
// (`extension.contributions`); a surface's `entry` is read only when a client
// opens it, into the frame document the server builds (`extension.frame`).
// Same approval gate as the worker: only an approved extension's entries,
// resolving inside its folder and matching the digests it was verified with,
// are ever read for a frame, and the extension's folder is never exposed to a
// client.

const READ_FAILURE_MESSAGE = copy.main.modules.extensionSurfaceEntries.aSurfacesEntryCouldNot
const CHANGED_MESSAGE = copy.main.modules.extensionSurfaceEntries.aSurfacesEntryChangedAfter

type EntryResolution = { path: string; absolute: string; expectedSha256: string }

type RendererEntriesResolution =
  { servable: true; entries: EntryResolution[] } | { servable: false; view: ThirdPartyRendererEntryView }

/** Every distinct `entry` its panels, doors, settings sections, custom editors and hidden pages name. */
function declaredEntries(installed: InstalledModule): string[] {
  const entries = new Set<string>()
  for (const point of EXTENSION_SURFACE_POINTS) {
    for (const surface of installed.extension.contributes[point])
      // A surface panel has no entry: its worker draws it.
      if (surface.entry !== undefined) entries.add(surface.entry)
  }
  // A hidden page's entry is read the same way, for its worker (server/extensions/hidden-pages/).
  for (const page of installed.extension.contributes.hiddenPages) entries.add(page.entry)
  return [...entries].sort()
}

// Pure availability check used both by the launch view (Settings → Extensions)
// and by the serving path below, so what the UI reports and what actually
// loads can never disagree.
function resolveRendererEntries(installed: InstalledModule): RendererEntriesResolution {
  const declared = declaredEntries(installed)
  if (!isExtensionRunnable(installed.standing)) {
    if (declared.length === 0) return { servable: false, view: { availability: 'none' } }
    return {
      servable: false,
      view: { availability: 'blocked', message: copy.main.modules.extensionSurfaceEntries.itsSurfacesAreHeldBack },
    }
  }
  const entries: EntryResolution[] = []
  for (const path of declared) {
    let absolute: string
    try {
      absolute = resolveContainedEntry(installed.moduleRoot, path, 'entry')
    } catch (error) {
      const message = errorMessage(error)
      return {
        servable: false,
        view: { availability: 'error', message: sanitizeEntryMessage(message, READ_FAILURE_MESSAGE) },
      }
    }
    if (!existsSync(absolute)) {
      return {
        servable: false,
        view: {
          availability: 'error',
          message: copy.main.modules.extensionSurfaceEntries.theSurfaceEntryIsMissing(path),
        },
      }
    }
    // Runnable means the files were verified; an entry outside that set was
    // never vouched for, whatever is on disk under its name now. A
    // development folder's are its files as they were last read.
    const expectedSha256 = installed.standing.verifiedFiles?.[path]
    if (expectedSha256 === undefined) {
      return {
        servable: false,
        view: { availability: 'error', message: copy.main.modules.extensionSurfaceEntries.theSurfaceEntryIsNot(path) },
      }
    }
    entries.push({ path, absolute, expectedSha256 })
  }
  return { servable: true, entries }
}

export function surfaceEntriesView(installed: InstalledModule): ThirdPartyRendererEntryView {
  const resolution = resolveRendererEntries(installed)
  if (!resolution.servable) return resolution.view
  return resolution.entries.length > 0 ? { availability: 'available' } : { availability: 'none' }
}

/** What each approved extension adds to a client; one whose surfaces cannot be drawn is a failure instead. */
export function collectExtensionContributions(modules: readonly InstalledModule[]): ExtensionContributionsResult {
  const result: ExtensionContributionsResult = { extensions: [], failures: {} }
  for (const installed of modules) {
    const resolution = resolveRendererEntries(installed)
    if (!resolution.servable) {
      // Extensions waiting for approval are reported through their launch statuses;
      // only a declared-but-broken entry is a failure.
      if (resolution.view.availability === 'error' && resolution.view.message) {
        result.failures[installed.key] = resolution.view.message
      }
      continue
    }
    result.extensions.push({
      id: installed.key,
      manifest: installed.manifest,
      extension: installed.extension,
      ...(installed.standing.contentDigest ? { revision: installed.standing.contentDigest } : {}),
    })
  }
  return result
}

/**
 * A surface's modules as its frame loads them, or why it cannot be drawn.
 * `contentKey` names exactly these modules (or this problem): two answers
 * with the same key hold the same code, so a frame document built from one
 * may be kept under it.
 */
export type SurfaceModulesAnswer =
  | { ok: true; entryPath: string; modules: SurfaceModule[]; token: string; contentKey: string }
  /** `problem`: the author's code is at fault, at its file and line (a syntax error, a bad import). */
  | { ok: false; message: string; problem?: SourceProblem; contentKey?: string }

// What has been transpiled, keyed by the file's path and the sha256 of the
// bytes it was transpiled from, which are bytes that were checked against
// the approval (or a development folder's bytes as they were read). The
// same bytes are never transpiled twice while they are kept here.
const transpiled = createBoundedCache<string>({
  maxEntries: 4096,
  maxWeight: 8 * 1024 * 1024,
  sizeOf: (code) => code.length,
})

// The module graph each surface entry was last built into, with every file
// that the build read, in the order it read them, and the sha256 of what
// each read returned (null for nothing). The build depends only on what its
// reads return, so when the same reads, made again now and in the same
// order, return the same bytes, it would build the same graph. The reads
// made again are the checks themselves: each file is still read and hashed
// against its approval, and only the transpile and the assembly are skipped.
type BuiltGraph = { trace: Array<[string, string | null]>; graph: SurfaceModuleGraph; contentKey: string }
const builtGraphs = createBoundedCache<BuiltGraph>({
  maxEntries: 64,
  maxWeight: 16 * 1024 * 1024,
  sizeOf: (built) => (built.graph.ok ? built.graph.modules.reduce((sum, module) => sum + module.code.length, 0) : 0),
})
let graphsBuilt = 0

/** How many module graphs this process has built: tests count the builds that a cache saved. */
export function surfaceGraphBuildCount(): number {
  return graphsBuilt
}

/** Whether any folder on `path`'s way down from `root` is a symbolic link. */
function throughLink(root: string, path: string): boolean {
  const segments = path.split('/')
  let at = root
  for (const segment of segments.slice(0, -1)) {
    at = join(at, segment)
    if (lstatSync(at).isSymbolicLink()) return true
  }
  return false
}

/**
 * One surface's entry and every module it imports, read now: an installed
 * extension's checked against the bytes it was verified with, a development
 * folder's as it is on disk (its approval is not bound to its code). Each
 * TypeScript or JSX file is transpiled as it is read (source-modules.ts),
 * unless the same bytes were transpiled before. Every file is read and
 * checked on every call, also when the graph built last time is used again.
 */
export async function readSurfaceModules(
  installed: InstalledModule,
  point: StudioExtensionSurfacePoint | 'hiddenPages',
  id: string,
): Promise<SurfaceModulesAnswer> {
  const contribution = installed.extension.contributes[point].find((surface) => surface.id === id)
  if (!contribution)
    return { ok: false, message: copy.main.modules.extensionSurfaceEntries.extensionHasNo(installed.key, point, id) }
  if (contribution.entry === undefined)
    return { ok: false, message: copy.modules.extensionSurfaceEntries.drawnByWorker(point, id, installed.key) }
  const resolution = resolveRendererEntries(installed)
  if (!resolution.servable)
    return {
      ok: false,
      message:
        resolution.view.message ?? copy.main.modules.extensionSurfaceEntries.extensionDrawsNothingNow(installed.key),
    }
  const verified = installed.standing.verifiedFiles ?? {}
  const development = installed.development !== undefined
  let changed = false
  const cache = new Map<string, string | null>()
  // The sha256 of what each read returned, in the order the paths were first read.
  const digests = new Map<string, string | null>()
  const read = (path: string): string | null => {
    if (cache.has(path)) return cache.get(path)!
    let text: string | null = null
    let digest: string | null = null
    try {
      // Only a file among those it was read with: a development folder's
      // digests are taken over what it serves (no node_modules, no dotted
      // folders, nothing through a link), an installed one's are what was
      // approved. A development folder's file is read again now, and never
      // through a folder that became a link since.
      const expected = verified[path]
      if (expected !== undefined) {
        const absolute = resolveContainedEntry(installed.moduleRoot, path, 'entry')
        const info = lstatSync(absolute)
        if (info.isFile() && !(development && throughLink(installed.moduleRoot, path))) {
          const bytes = readFileSync(absolute)
          const actual = createHash('sha256').update(bytes).digest('hex')
          if (!development && actual !== expected) changed = true
          else {
            text = bytes.toString('utf8')
            digest = actual
          }
        }
      }
    } catch {
      text = null
      digest = null
    }
    cache.set(path, text)
    digests.set(path, digest)
    return text
  }
  // Called only with the text that `read` returned for `path`, so its digest describes it.
  const transpile = (path: string, source: string): string => {
    const key = `${path}\0${digests.get(path)}`
    const kept = transpiled.get(key)
    if (kept !== undefined) return kept
    const code = transpileExtensionSource(path, source)
    transpiled.set(key, code)
    return code
  }
  const graphKey = `${installed.moduleRoot}\0${contribution.entry}`
  const previous = builtGraphs.get(graphKey)
  let built: BuiltGraph | undefined
  if (previous) {
    // Stops at the first read that differs: the reads up to it are the ones a
    // fresh build makes too, so none is made that a fresh build would not make.
    let same = true
    for (const [path, digest] of previous.trace) {
      read(path)
      if (digests.get(path) !== digest) {
        same = false
        break
      }
    }
    if (same) built = previous
  }
  if (!built) {
    graphsBuilt += 1
    const graph = buildSurfaceModules(contribution.entry, read, transpile)
    built = { trace: [...digests], graph, contentKey: `graph-${graphsBuilt}` }
    if (!changed) builtGraphs.set(graphKey, built)
  }
  // The same refusal as without the cache: the reads made now are the ones a build makes.
  if (changed) return { ok: false, message: CHANGED_MESSAGE }
  const { graph, contentKey } = built
  if (!graph.ok)
    return {
      ok: false,
      message: sanitizeEntryMessage(formatSourceProblem(graph.problem), READ_FAILURE_MESSAGE),
      problem: graph.problem,
      contentKey,
    }
  return { ok: true, entryPath: contribution.entry, modules: graph.modules, token: graph.token, contentKey }
}
