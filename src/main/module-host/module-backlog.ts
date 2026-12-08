// The Backlog for extensions (SDK `getBacklogService` in the worker, and a
// surface's `backlog.*` through `extension.call`): list, locate, create and
// change items of a workspace's Backlog.
//
// Nothing here writes a file. Every write is a call into the app's own Backlog
// service (backlog-service.ts) — the path the Backlog panel, the phone and the
// Studio MCP gateway use — made inside that project's mutation lane, so a
// module's write cannot interleave with another writer's and ids, file names
// and frontmatter follow the app's rules. Whether an extension may call it is
// the host's gate (extension-host-gate.ts): `backlog:read` for reads and
// `backlog:operate` for writes, of the extension and of whoever invoked it.

import { readdir, readFile, stat } from 'node:fs/promises'
import { join } from 'node:path'

import {
  backlogAbsolutePath,
  createBacklogItem as createBacklogScanItem,
  isBacklogCriticality,
  isBacklogDifficulty,
  isBacklogRisk,
  isBacklogType,
  scanBacklog,
  type BacklogFilesystemAdapter,
  type BacklogItem,
  type BacklogItemObjectMetadata,
  type BacklogItemStatus,
  type BacklogScanResult,
} from '../../shared/backlog/scan'
import { formatBacklogDisplayId } from '../../shared/backlog/item-id'
import type {
  ModuleBacklogErrorCode,
  ModuleBacklogRegistry,
  ModuleBacklogResult,
} from '../../shared/modules/backlog-service'
import type { BacklogTriageInput } from '../../shared/electron-api'
import { errorMessage } from '../../shared/errors'
import {
  addOrUpdateBacklogLink,
  BACKLOG_ITEM_MAX_BYTES,
  createBacklogItem,
  peekBacklogDisplayKey,
  readBacklogItem,
  readBacklogObjectStore,
  realBacklogFolder,
  realPathInBacklogFolder,
  resolveBacklogLocation,
  updateBacklogModuleMetadata,
  updateBacklogStatus,
  updateBacklogTriage,
  withBacklogWorkspaceLock,
} from '../backlog-service'
import { readConfinedFile } from '../confined-file'
import { copy } from '../../shared/copy'

/** A workspace as this service needs it: its id, name and project folder. */
export type ModuleBacklogWorkspace = { id: string; name: string; folderPath: string | null }

export type ModuleBacklogDeps = {
  /** The workspace by id, read fresh on each call; null when unknown. */
  getWorkspace: (workspaceId: string) => ModuleBacklogWorkspace | null
}

type Failure = { ok: false; code: ModuleBacklogErrorCode; message: string }

const STATUSES: ReadonlySet<string> = new Set<BacklogItemStatus>([
  'idea',
  'ready',
  'in_progress',
  'needs_input',
  'completed',
  'archived',
])
const LINK_TYPES: ReadonlySet<string> = new Set(['execution', 'issue', 'review', 'artifact', 'external', 'agent'])
const EPIC_SLUG = /^[a-z0-9][a-z0-9-]*$/
const MAX_TITLE = 300
const MAX_BODY = 256 * 1024

const failure = (code: ModuleBacklogErrorCode, message: string): Failure => ({ ok: false, code, message })

const nodeBacklogFs: BacklogFilesystemAdapter = {
  async pathExists(path) {
    try {
      await stat(path)
      return true
    } catch {
      return false
    }
  },
  async readdir(path) {
    const entries = await readdir(path, { withFileTypes: true })
    return entries.map((entry) => ({ name: entry.name, isDir: entry.isDirectory() }))
  },
  readfile: (path) => readFile(path, 'utf-8'),
  async statPath(path) {
    const info = await stat(path)
    return {
      isFile: info.isFile(),
      isDirectory: info.isDirectory(),
      sizeBytes: info.size,
      modifiedAt: info.mtime.toISOString(),
      modifiedAtMs: info.mtimeMs,
    }
  },
}

/**
 * The disk, as a backlog scan reads it, held to the backlog's real folder: a
 * file that links out of it is reported unreadable rather than read, as every
 * read in the Backlog service is (`realPathInBacklogFolder`).
 */
function nodeBacklogFsIn(folder: string | null): BacklogFilesystemAdapter {
  return {
    ...nodeBacklogFs,
    async readfile(path) {
      const real = await realPathInBacklogFolder(folder, path)
      if (!real) throw new Error(copy.main.moduleHost.moduleBacklog.thisFileIsALink)
      return readConfinedFile(real, 'utf-8', { maxBytes: BACKLOG_ITEM_MAX_BYTES })
    },
  }
}

export function createModuleBacklogRegistry(deps: ModuleBacklogDeps): ModuleBacklogRegistry {
  // The project folder a workspace's Backlog belongs to: its durable root, the
  // folder the Backlog panel reads, never a worktree a chat runs in.
  function folderOf(workspaceId: unknown): { folder: string; name: string } | Failure {
    if (typeof workspaceId !== 'string' || !workspaceId.trim()) {
      return failure('invalid_input', copy.main.moduleHost.moduleBacklog.aWorkspaceIdIsRequired)
    }
    const workspace = deps.getWorkspace(workspaceId)
    if (!workspace)
      return failure('unknown_workspace', copy.main.moduleHost.moduleBacklog.thereIsNoOpenWorkspace(workspaceId))
    if (!workspace.folderPath) {
      return failure(
        'workspace_folder_missing',
        copy.main.moduleHost.moduleBacklog.workspaceHasNoProjectFolder(workspaceId),
      )
    }
    return { folder: workspace.folderPath, name: workspace.name }
  }

  // An item is named by its view id: the logical `backlog/…` path. It must be
  // one that exists, or a link or metadata write would conjure a record for a
  // file that is not there.
  async function itemPath(folder: string, itemId: unknown): Promise<string | Failure> {
    if (typeof itemId !== 'string' || !itemId.trim())
      return failure('invalid_input', copy.main.moduleHost.moduleBacklog.anItemIdIsRequired)
    const read = await readBacklogItem(folder, itemId.trim())
    if (!read.ok) {
      return /does not exist/.test(read.message)
        ? failure('not_found', copy.main.moduleHost.moduleBacklog.thereIsNoBacklogItem(itemId))
        : failure('invalid_input', read.message)
    }
    return read.item.relativePath
  }

  // A write's outcome in the service's vocabulary: the Backlog service's own
  // refusals carry its sentence.
  function written(result: { ok: true } | { ok: false; message: string }): ModuleBacklogResult {
    if (result.ok) return { ok: true }
    return /file not found|does not exist/i.test(result.message)
      ? failure('not_found', result.message)
      : failure('backlog_unavailable', result.message)
  }

  // A mutation of one existing item, in the project's lane.
  async function mutate(
    workspaceId: string,
    itemId: string,
    write: (folder: string, relativePath: string) => Promise<ModuleBacklogResult>,
  ): Promise<ModuleBacklogResult> {
    const resolved = folderOf(workspaceId)
    if ('ok' in resolved) return resolved
    try {
      return await withBacklogWorkspaceLock(resolved.folder, async () => {
        const relativePath = await itemPath(resolved.folder, itemId)
        if (typeof relativePath !== 'string') return relativePath
        return write(resolved.folder, relativePath)
      })
    } catch (error) {
      return failure('backlog_unavailable', errorMessage(error))
    }
  }

  return {
    async list(_moduleId, workspaceId) {
      const resolved = folderOf(workspaceId)
      if ('ok' in resolved) return resolved
      try {
        const located = await resolveBacklogLocation(resolved.folder)
        if (!located.ok) return failure('backlog_unavailable', located.message)
        if (!located.location.exists) return { ok: true, items: [] }
        const location = { workspaceRoot: located.location.workspaceRoot, root: located.location.root }
        const scan = await scanBacklog(location, nodeBacklogFsIn(await realBacklogFolder(location)))
        if (scan.state === 'error') {
          const cause = scan.errors[0]
          return failure('backlog_unavailable', copy.main.moduleHost.moduleBacklog.theBacklogCouldNotBe(cause))
        }
        return { ok: true, items: await hydrate(resolved.folder, scan) }
      } catch (error) {
        return failure('backlog_unavailable', errorMessage(error))
      }
    },

    async getLocation(_moduleId, workspaceId) {
      const resolved = folderOf(workspaceId)
      if ('ok' in resolved) return resolved
      const located = await resolveBacklogLocation(resolved.folder)
      if (!located.ok) return failure('backlog_unavailable', located.message)
      const { root, isDefault, exists } = located.location
      return { ok: true, location: { root, isDefault, exists } }
    },

    async create(_moduleId, workspaceId, input) {
      const resolved = folderOf(workspaceId)
      if ('ok' in resolved) return resolved
      const invalid = invalidCreateInput(input)
      if (invalid) return failure('invalid_input', invalid)
      // The app's own create path: it takes the project's lane itself, mints
      // the next id, picks a unique file name under the epic's folder and
      // writes with `wx`, so nothing here has to repeat its rules.
      const created = await createBacklogItem({
        workspaceRoot: resolved.folder,
        title: input.title.trim(),
        ...(input.body?.trim() ? { description: input.body } : {}),
        ...(input.status ? { status: input.status } : {}),
        ...(input.type ? { type: input.type } : {}),
        ...(input.epic ? { epic: input.epic } : {}),
        ...(input.difficulty ? { difficulty: input.difficulty } : {}),
        ...(input.criticality ? { criticality: input.criticality } : {}),
        ...(input.risk ? { risk: input.risk } : {}),
      })
      if (!created.ok) return failure('backlog_unavailable', created.message)
      const located = await resolveBacklogLocation(resolved.folder)
      const path =
        (located.ok
          ? backlogAbsolutePath(
              { workspaceRoot: located.location.workspaceRoot, root: located.location.root },
              created.relativePath,
            )
          : null) ?? join(resolved.folder, created.relativePath)
      const key = await peekBacklogDisplayKey(resolved.folder).catch(() => null)
      return {
        ok: true,
        id: created.relativePath,
        relativePath: created.relativePath,
        path,
        numericId: created.numericId,
        ...(key ? { displayId: formatBacklogDisplayId({ key, numericId: created.numericId }) } : {}),
      }
    },

    updateStatus(_moduleId, workspaceId, itemId, status) {
      if (typeof status !== 'string' || !STATUSES.has(status)) {
        return Promise.resolve(
          failure('invalid_input', copy.main.moduleHost.moduleBacklog.isNotABacklogItem(String(status))),
        )
      }
      return mutate(workspaceId, itemId, async (folder, relativePath) =>
        written(await updateBacklogStatus({ workspaceRoot: folder, relativePath, status })),
      )
    },

    updateTriage(_moduleId, workspaceId, itemId, triage) {
      const invalid = invalidTriage(triage)
      if (invalid) return Promise.resolve(failure('invalid_input', invalid))
      return mutate(workspaceId, itemId, async (folder, relativePath) => {
        if (!('difficulty' in triage) && !('criticality' in triage) && !('risk' in triage)) return { ok: true }
        // Validated above, so each value is one of the app's or null.
        const update: BacklogTriageInput = { workspaceRoot: folder, relativePath }
        if ('difficulty' in triage) update.difficulty = (triage.difficulty ?? null) as BacklogTriageInput['difficulty']
        if ('criticality' in triage)
          update.criticality = (triage.criticality ?? null) as BacklogTriageInput['criticality']
        if ('risk' in triage) update.risk = (triage.risk ?? null) as BacklogTriageInput['risk']
        return written(await updateBacklogTriage(update))
      })
    },

    addLink(moduleId, workspaceId, itemId, link) {
      const invalid = invalidLink(moduleId, link)
      if (invalid) return Promise.resolve(failure('invalid_input', invalid))
      return mutate(workspaceId, itemId, async (folder, relativePath) =>
        written(
          await addOrUpdateBacklogLink({
            workspaceRoot: folder,
            relativePath,
            // The owner is the caller, whatever the link said.
            link: { ...link, moduleId },
          }),
        ),
      )
    },

    updateModuleMetadata(moduleId, workspaceId, itemId, value) {
      try {
        if (value !== undefined) JSON.stringify(value)
      } catch {
        return Promise.resolve(failure('invalid_input', copy.main.moduleHost.moduleBacklog.moduleMetadataMustBeJSON))
      }
      return mutate(workspaceId, itemId, async (folder, relativePath) =>
        written(await updateBacklogModuleMetadata({ workspaceRoot: folder, relativePath, moduleId, value })),
      )
    },
  }
}

// The scan's items with what the app keeps beside each file (links, module
// metadata) and the display id composed from the workspace's key: the same
// item the Backlog panel holds, read without writing anything.
async function hydrate(folder: string, scan: BacklogScanResult): Promise<BacklogItem[]> {
  const store = await readBacklogObjectStore(folder)
  const byPath = new Map(
    (store.ok ? store.store.items : []).map((record) => [record.source.relativePath.toLowerCase(), record]),
  )
  const key = await peekBacklogDisplayKey(folder).catch(() => null)
  return scan.items.map((scanned) => {
    const record = byPath.get(scanned.relativePath.toLowerCase())
    const object: BacklogItemObjectMetadata | undefined = record
      ? {
          objectId: record.id,
          metadata: record.metadata ?? {},
          links: record.links ?? [],
          highlight: record.highlight,
          createdAt: record.createdAt,
          updatedAt: record.updatedAt,
        }
      : undefined
    const item = object
      ? createBacklogScanItem({
          path: scanned.path,
          relativePath: scanned.relativePath,
          sourceContent: scanned.sourceContent,
          stats: { modifiedAtMs: scanned.modifiedAt, sizeBytes: scanned.size },
          object,
        })
      : scanned
    return key && typeof item.numericId === 'number'
      ? { ...item, displayId: formatBacklogDisplayId({ key, numericId: item.numericId }) }
      : item
  })
}

function invalidCreateInput(input: unknown): string | null {
  const value = input as Record<string, unknown> | null
  if (!value || typeof value !== 'object') return copy.main.moduleHost.moduleBacklog.theNewItemIsRequired
  if (typeof value.title !== 'string' || !value.title.trim()) return copy.main.moduleHost.moduleBacklog.aTitleIsRequired
  if (value.title.length > MAX_TITLE) return copy.main.moduleHost.moduleBacklog.aTitleIsAtMost(MAX_TITLE)
  if (value.body !== undefined && typeof value.body !== 'string')
    return copy.main.moduleHost.moduleBacklog.bodyMustBeAString
  if (typeof value.body === 'string' && value.body.length > MAX_BODY)
    return copy.main.moduleHost.moduleBacklog.theBodyIsTooLong
  if (value.status !== undefined && (typeof value.status !== 'string' || !STATUSES.has(value.status))) {
    return copy.main.moduleHost.moduleBacklog.isNotABacklogItem(String(value.status))
  }
  if (value.status === 'archived') return copy.main.moduleHost.moduleBacklog.aNewItemCannotStart
  if (value.type !== undefined && !isBacklogType(value.type))
    return copy.main.moduleHost.moduleBacklog.isNotABacklogType(String(value.type))
  if (value.epic !== undefined && (typeof value.epic !== 'string' || !EPIC_SLUG.test(value.epic))) {
    return copy.main.moduleHost.moduleBacklog.isNotAnEpicSlug(String(value.epic))
  }
  if (value.difficulty !== undefined && !isBacklogDifficulty(value.difficulty)) {
    return copy.main.moduleHost.moduleBacklog.isNotADifficulty(String(value.difficulty))
  }
  if (value.criticality !== undefined && !isBacklogCriticality(value.criticality)) {
    return copy.main.moduleHost.moduleBacklog.isNotACriticality(String(value.criticality))
  }
  if (value.risk !== undefined && !isBacklogRisk(value.risk))
    return copy.main.moduleHost.moduleBacklog.isNotARisk(String(value.risk))
  return null
}

function invalidTriage(triage: unknown): string | null {
  const value = triage as Record<string, unknown> | null
  if (!value || typeof value !== 'object') return copy.main.moduleHost.moduleBacklog.theTriageToChangeIs
  if (value.difficulty != null && !isBacklogDifficulty(value.difficulty)) {
    return copy.main.moduleHost.moduleBacklog.isNotADifficulty(String(value.difficulty))
  }
  if (value.criticality != null && !isBacklogCriticality(value.criticality)) {
    return copy.main.moduleHost.moduleBacklog.isNotACriticality(String(value.criticality))
  }
  if (value.risk != null && !isBacklogRisk(value.risk))
    return copy.main.moduleHost.moduleBacklog.isNotARisk(String(value.risk))
  return null
}

function invalidLink(moduleId: string, link: unknown): string | null {
  const value = link as Record<string, unknown> | null
  if (!value || typeof value !== 'object') return copy.main.moduleHost.moduleBacklog.theLinkIsRequired
  if (value.moduleId !== undefined && value.moduleId !== moduleId) {
    return copy.main.moduleHost.moduleBacklog.aModuleRecordsLinksAs(String(value.moduleId), moduleId)
  }
  if (typeof value.id !== 'string' || !value.id.trim()) return copy.main.moduleHost.moduleBacklog.aLinkIdIsRequired
  if (typeof value.type !== 'string' || !LINK_TYPES.has(value.type))
    return copy.main.moduleHost.moduleBacklog.isNotALinkType(String(value.type))
  if (typeof value.label !== 'string') return copy.main.moduleHost.moduleBacklog.aLinkLabelIsRequired
  const target = value.target as Record<string, unknown> | null
  if (!target || typeof target !== 'object' || typeof target.kind !== 'string' || typeof target.id !== 'string') {
    return copy.main.moduleHost.moduleBacklog.aLinkTargetNeedsA
  }
  return null
}
