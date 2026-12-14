import { createHash } from 'node:crypto'
import { resolve } from 'node:path'

import { tierRank, type ExtensionTier } from '../../../packages/extension-sdk/src/manifest-schema'
import { extensionHookApprovalLines, isExtensionHookPoint } from '../../../packages/extension-sdk/src/hooks'
import { EXTENSION_SIGNATURE_FILENAME } from '../../../packages/extension-sdk/src/extension-manifest'
import type { ModuleFileDigests } from '../../shared/modules/manifest'
import type { ExtensionManifest } from '../../shared/modules/third-party-manifest'
import type { StudioDatabase } from '../../server/db/database'
import { createRecordTable, type RecordTable } from '../../server/db/record-table'
import { copy } from '../../shared/copy'

// What the person approved an extension for, on this machine.
//
// An extension that only carries content asks nothing. Anything above content
// (declarative, ui, worker) waits for the person's approval before Studio
// draws or runs any of it, and the approval is bound to a fingerprint: a
// sha256 over what the extension may do (its permissions, sorted, its tier,
// whether it has a worker and whether that worker runs in the background) and
// over the content of every file it ships. Approving names the fingerprint the
// person was shown, so they approve exactly what they saw.
//
// What it hands the person's agents asks by what it can do. A skill (words an
// agent reads) and a hosted MCP server (a URL an agent reaches) are listed at
// install and ask nothing. A local MCP server is a command the agents start on
// this machine: approved once, at install, with its command, arguments and
// environment shown, and bound into its entry here with every file the
// extension ships, so an update that changes any of them asks again.
//
// Install asks once. A later install of the same extension changes the
// fingerprint (its files changed), and keeps the approval when it asks for no
// more access than was approved (`accessGrowth` is empty); otherwise it waits
// for the person again. An uninstall forgets the approval.
//
// Kept in `<dataDir>/extension-approvals.json`, {installKey: {fingerprint,
// access}}. A missing or malformed file approves nothing: the safe default.

export type ExtensionAccess = {
  /** The permissions it asks for, sorted. */
  permissions: string[]
  tier: ExtensionTier
  /** It has a worker (`main`): code Studio runs in its own process. */
  worker: boolean
  /** Its worker is started when it is switched on and kept running. */
  background: boolean
  /** The MCP tools it serves agents, by name, with their access. */
  tools: Record<string, 'read' | 'operate'>
  /**
   * Its commands that run one of Studio's own actions, as `<command>=<action>`,
   * and those that run in place of one (`replaces`), as
   * `<command>=replaces:<action>`, sorted. A replacement takes a key, a menu
   * item or a palette entry the person knows as Studio's, so a new one is
   * asked for again; it lives in this list so the stored record keeps its shape.
   */
  actions: string[]
  /**
   * Its custom editors, the files each takes and whether it opens them by
   * default, as `<editor>=<suffixes and names, lower case, sorted>|<priority>`,
   * sorted: an editor opens the person's files in the extension's code, so a
   * new one, one that takes more files, or one that goes from being offered
   * to opening them by default, is asked for again.
   */
  editors: string[]
  /**
   * The points its worker hooks (`contributes.hooks`), sorted: a hook sees,
   * and before an action may change or refuse, what the person's agents and
   * Studio do, so one it did not hook before is asked for again.
   */
  hooks: string[]
  /**
   * Its local (stdio) MCP servers, as `<server>=<digest>`, sorted: the digest
   * covers the command, its arguments, its environment and every file the
   * extension ships (`localServerRunDigest`).
   */
  localServers: string[]
}

export type ExtensionApprovalRecord = {
  fingerprint: string
  access: ExtensionAccess
  /**
   * The development folder this approval is for, by its real path: present
   * only for one. Discovery writes it, for what the folder asks for now
   * (`keepDevelopmentFolderApprovals`); it never covers another folder, or an
   * installed extension under the same key.
   */
  devFolder?: string
}

type AccessManifest = Pick<ExtensionManifest, 'permissions' | 'tier' | 'main' | 'background' | 'contributes'>

/**
 * The digest a local MCP server's approval is bound to: its command, its
 * arguments, its environment, and the extension's files it may run. Studio
 * cannot tell which of them a command reads, and a command may run any of
 * them (a script beside a skill's SKILL.md, a file named like an image), so
 * every file counts but the signature, extension.json included. Without
 * digests (files that cannot be read) it binds to that, so it never matches an
 * approval.
 */
export function localServerRunDigest(
  server: ExtensionManifest['contributes']['mcpServers'][number],
  files: ModuleFileDigests | undefined,
): string {
  const hash = createHash('sha256')
  hash.update(`command:${server.command ?? ''}\0`)
  for (const arg of server.args ?? []) hash.update(`arg:${arg}\0`)
  for (const variable of [...(server.env ?? [])].sort((a, b) => a.name.localeCompare(b.name)))
    hash.update(`env:${variable.name}=${variable.value}\0`)
  if (!files) return `sha256-${hash.update('files:unavailable').digest('hex')}`
  for (const path of Object.keys(files).sort()) {
    if (path === EXTENSION_SIGNATURE_FILENAME) continue
    hash.update(`file:${path}=${files[path]}\0`)
  }
  return `sha256-${hash.digest('hex')}`
}

/** How `actions` marks a command that runs in place of a Studio action rather than running it. */
const REPLACES = 'replaces:'

/** What an extension's manifest asks for, its local MCP servers bound to the files it ships. */
export function extensionAccess(manifest: AccessManifest, files?: ModuleFileDigests): ExtensionAccess {
  return {
    permissions: [...new Set(manifest.permissions)].sort(),
    tier: manifest.tier,
    worker: manifest.main !== undefined,
    background: manifest.background === true,
    tools: Object.fromEntries(manifest.contributes.mcpTools.map((tool) => [tool.name, tool.access])),
    actions: manifest.contributes.commands
      .flatMap((command) => [
        ...(command.action === undefined ? [] : [`${command.id}=${command.action}`]),
        ...(command.replaces === undefined ? [] : [`${command.id}=${REPLACES}${command.replaces}`]),
      ])
      .sort(),
    editors: manifest.contributes.customEditors
      .map((editor) => `${editor.id}=${editorFiles(editor).join(',')}|${editor.priority ?? 'default'}`)
      .sort(),
    hooks: [...new Set(manifest.contributes.hooks.map((hook) => hook.point))].sort(),
    localServers: manifest.contributes.mcpServers
      .filter((server) => server.transport === 'stdio')
      .map((server) => `${server.id}=${localServerRunDigest(server, files)}`)
      .sort(),
  }
}

function editorFiles(editor: { extensions?: string[]; filenames?: string[] }): string[] {
  return [
    ...new Set([...(editor.extensions ?? []), ...(editor.filenames ?? [])].map((name) => name.toLowerCase())),
  ].sort()
}

/**
 * Whether an extension waits for the person's approval. Content never does,
 * code (ui, worker) always does. A declarative one does when it carries
 * something that acts for the person: a command, a menu item or a top bar
 * button, or a local MCP server. One whose declarative part
 * is only skills and hosted MCP servers is listed at install and asks nothing.
 */
export function extensionNeedsApproval(manifest: Pick<ExtensionManifest, 'tier' | 'contributes'>): boolean {
  if (manifest.tier === 'content') return false
  if (manifest.tier !== 'declarative') return true
  const { commands, menus, topBarItems, mcpServers } = manifest.contributes
  return (
    commands.length + menus.length + topBarItems.length > 0 || mcpServers.some((server) => server.transport === 'stdio')
  )
}

/**
 * Whether an installed extension waits for the person's approval, as Studio
 * judges it: its tier and contributions (`extensionNeedsApproval`), or, for
 * one installed from outside the window (`askPerson`), anything but content.
 * One rule for its standing and for whether an update of it asks more.
 */
export function installedNeedsApproval(
  manifest: Pick<ExtensionManifest, 'tier' | 'contributes'>,
  options: { askPerson?: boolean } = {},
): boolean {
  return extensionNeedsApproval(manifest) || (options.askPerson === true && manifest.tier !== 'content')
}

// Extensions once added model providers, and a fingerprint named them on this
// line. They no longer do, and the line stays, empty, so that the approvals
// given before still match and nobody is asked again for the same access.
const RETIRED_PROVIDERS_LINE = 'providers:'

/** The fingerprint an approval is bound to: what it may do, and the content of its files. */
export function extensionApprovalFingerprint(access: ExtensionAccess, contentDigest: string): string {
  const canonical = [
    `permissions:${[...access.permissions].sort().join(',')}`,
    `tier:${access.tier}`,
    `worker:${access.worker ? 1 : 0}`,
    `background:${access.background ? 1 : 0}`,
    `localServers:${[...access.localServers].sort().join(',')}`,
    RETIRED_PROVIDERS_LINE,
    `content:${contentDigest}`,
  ].join('\0')
  return `sha256-${createHash('sha256').update(canonical).digest('hex')}`
}

/**
 * The fingerprint a development folder's approval is bound to: everything it
 * may do (each part of `access`, its local MCP servers by their command,
 * arguments and environment), and the folder itself. Not its files: a
 * development folder is the author's working copy, and its code changes at
 * every save. A save that asks for more gets a new fingerprint, which is
 * approved too (`developmentFolderApproval`).
 */
export function devFolderApprovalFingerprint(access: ExtensionAccess, folder: string): string {
  const canonical = [
    `dev-folder:${folder}`,
    `permissions:${[...access.permissions].sort().join(',')}`,
    `tier:${access.tier}`,
    `worker:${access.worker ? 1 : 0}`,
    `background:${access.background ? 1 : 0}`,
    `tools:${Object.entries(access.tools)
      .map(([name, level]) => `${name}=${level}`)
      .sort()
      .join(',')}`,
    `actions:${[...access.actions].sort().join(',')}`,
    `editors:${[...access.editors].sort().join(',')}`,
    `hooks:${[...access.hooks].sort().join(',')}`,
    `localServers:${[...access.localServers].sort().join(',')}`,
    RETIRED_PROVIDERS_LINE,
  ].join('\0')
  return `sha256-${createHash('sha256').update(canonical).digest('hex')}`
}

/**
 * The approval that a development folder holds as it is now: everything that
 * it asks for, bound to the folder. Its local servers are bound to their
 * command, arguments and environment, not to the files that they may run,
 * since those are the working copy.
 */
export function developmentFolderApproval(
  folder: string,
  manifest: AccessManifest,
): ExtensionApprovalRecord & { devFolder: string } {
  const access = extensionAccess(manifest, {})
  return { fingerprint: devFolderApprovalFingerprint(access, folder), access, devFolder: folder }
}

/**
 * What `next` asks for beyond `approved`, in words for the person: each
 * permission it adds, a higher tier, a worker, a background worker, and each
 * contribution that carries authority, judged per entry: an MCP tool agents
 * did not have, a tool that may now change things, a command that runs a
 * Studio action it did not run or runs in place of one it did not replace.
 * Empty when it may keep the approval.
 */
export function accessGrowth(approved: ExtensionAccess, next: ExtensionAccess): string[] {
  const growth: string[] = next.permissions
    .filter((permission) => !approved.permissions.includes(permission))
    .map((permission) => copy.main.modules.extensionApprovals.thePermission(permission))
  if (tierRank(next.tier) > tierRank(approved.tier))
    growth.push(copy.main.modules.extensionApprovals.theTier(next.tier))
  if (next.worker && !approved.worker) growth.push(copy.main.modules.extensionApprovals.aWorker)
  if (next.background && !approved.background) growth.push(copy.main.modules.extensionApprovals.aWorkerThatRunsIn)
  for (const [name, access] of Object.entries(next.tools)) {
    const before = Object.hasOwn(approved.tools, name) ? approved.tools[name] : undefined
    if (before === undefined) growth.push(copy.main.modules.extensionApprovals.theMCPTool(name))
    else if (access === 'operate' && before === 'read')
      growth.push(copy.main.modules.extensionApprovals.theMCPToolChangingThings(name))
  }
  for (const action of next.actions)
    if (!approved.actions.includes(action)) {
      const [command, ...rest] = action.split('=')
      const target = rest.join('=')
      growth.push(
        target.startsWith(REPLACES)
          ? copy.main.modules.extensionApprovals.theCommandRunningInPlace(command, target.slice(REPLACES.length))
          : copy.main.modules.extensionApprovals.theCommandRunning(command, target),
      )
    }
  const editorOf = (entry: string) => {
    const [files = '', priority = 'default'] = entry.slice(entry.indexOf('=') + 1).split('|')
    return { id: entry.slice(0, entry.indexOf('=')), files: files.split(','), priority }
  }
  const approvedEditors = new Map(approved.editors.map((entry) => [editorOf(entry).id, editorOf(entry)]))
  for (const entry of next.editors) {
    const { id, files, priority } = editorOf(entry)
    const before = approvedEditors.get(id)
    const added = before ? files.filter((file) => !before.files.includes(file)) : files
    if (added.length > 0)
      growth.push(
        before
          ? copy.main.modules.extensionApprovals.theEditorOpeningFilesToo(id, added.join(', '))
          : copy.main.modules.extensionApprovals.theEditorOpeningFiles(id, added.join(', ')),
      )
    if (before && before.priority === 'option' && priority === 'default')
      growth.push(copy.main.modules.extensionApprovals.theEditorOpeningItsFiles(id))
  }
  for (const point of next.hooks)
    if (!approved.hooks.includes(point)) {
      const [line] = isExtensionHookPoint(point) ? extensionHookApprovalLines([point]) : []
      growth.push(
        line ? copy.main.modules.extensionApprovals.aHook(line) : copy.main.modules.extensionApprovals.theHook(point),
      )
    }
  const entries = (list: readonly string[]) =>
    new Map(list.map((entry) => [entry.slice(0, entry.indexOf('=')), entry.slice(entry.indexOf('=') + 1)]))
  const approvedServers = entries(approved.localServers)
  for (const [id, digest] of entries(next.localServers)) {
    const before = approvedServers.get(id)
    if (before === undefined) growth.push(copy.main.modules.extensionApprovals.theLocalMCPServer(id))
    else if (before !== digest) growth.push(copy.main.modules.extensionApprovals.theLocalMCPServerWith(id))
  }
  return growth
}

// ── The store ────────────────────────────────────────────────────────────────

const isTier = (value: unknown): value is ExtensionTier =>
  value === 'content' || value === 'declarative' || value === 'ui' || value === 'worker'

function readRecord(value: unknown): ExtensionApprovalRecord | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  const { fingerprint, access, devFolder } = value as Record<string, unknown>
  if (devFolder !== undefined && typeof devFolder !== 'string') return null
  if (typeof fingerprint !== 'string' || !fingerprint.startsWith('sha256-')) return null
  if (!access || typeof access !== 'object' || Array.isArray(access)) return null
  // A record written while extensions added model providers also holds a
  // `providers` list, which is read past.
  const { permissions, tier, worker, background, tools, actions, editors, hooks, localServers } = access as Record<
    string,
    unknown
  >
  const strings = (list: unknown): list is string[] =>
    Array.isArray(list) && list.every((entry) => typeof entry === 'string')
  if (!strings(permissions) || !strings(actions) || !strings(editors) || !strings(hooks)) return null
  if (!strings(localServers)) return null
  if (!isTier(tier) || typeof worker !== 'boolean' || typeof background !== 'boolean') return null
  if (!tools || typeof tools !== 'object' || Array.isArray(tools)) return null
  const toolAccess = Object.entries(tools as Record<string, unknown>)
  if (!toolAccess.every(([, value]) => value === 'read' || value === 'operate')) return null
  return {
    fingerprint,
    ...(typeof devFolder === 'string' ? { devFolder } : {}),
    access: {
      permissions: [...permissions].sort(),
      tier,
      worker,
      background,
      tools: Object.fromEntries(toolAccess) as Record<string, 'read' | 'operate'>,
      actions: [...actions].sort(),
      editors: [...editors].sort(),
      hooks: [...hooks].sort(),
      localServers: [...localServers].sort(),
    },
  }
}

// The approvals of the data folder a Studio server holds, kept in its
// database (`extension_approvals`, a row per install key) and in memory:
// read once when the server opens the database, and the authority after
// that. Kept by the folder's path, since every reader here is handed one.
// A folder no server here holds approves nothing, which is what the shell
// reads (it only reveals an extension's folder, whatever its standing).
type KeptApprovals = { approvals: Map<string, ExtensionApprovalRecord>; table: RecordTable; writes: Promise<unknown> }
const kept = new Map<string, KeptApprovals>()

/** Keep the approvals of `dataDir` in its database from now on; returns the way to stop (the server's shutdown). */
export function keepExtensionApprovalsIn(dataDir: string, database: StudioDatabase): () => void {
  const table = createRecordTable(database, 'extension_approvals')
  const approvals = new Map<string, ExtensionApprovalRecord>()
  for (const row of table.loadNow()) {
    let record: ExtensionApprovalRecord | null = null
    try {
      record = readRecord(JSON.parse(row.body))
    } catch {
      record = null
    }
    // Unreadable approves nothing.
    if (row.id.length > 0 && record) approvals.set(row.id, record)
  }
  const key = resolve(dataDir)
  const entry: KeptApprovals = { approvals, table, writes: Promise.resolve() }
  kept.set(key, entry)
  return () => {
    if (kept.get(key) === entry) kept.delete(key)
  }
}

/** Every approval on this machine, by install key. */
export function readExtensionApprovalsSync(dataDir: string): Map<string, ExtensionApprovalRecord> {
  return new Map(kept.get(resolve(dataDir))?.approvals ?? [])
}

export type ApprovalWriteResult = { ok: true } | { ok: false; message: string }

/** Record (or, with null, forget) the approval of one install key; resolves once it is committed. */
export function writeExtensionApproval(
  dataDir: string,
  key: string,
  record: ExtensionApprovalRecord | null,
): Promise<ApprovalWriteResult> {
  const entry = kept.get(resolve(dataDir))
  if (!entry)
    return Promise.resolve({ ok: false, message: copy.main.modules.extensionApprovals.noBuildDogServerHereKeeps })
  // One at a time, each from what the one before left, so two at once cannot
  // lose one; held in memory only once it is committed.
  const run = entry.writes.then(async (): Promise<ApprovalWriteResult> => {
    const next = new Map(entry.approvals)
    if (record) next.set(key, record)
    else if (!next.delete(key)) return { ok: true }
    const saved = await entry.table.save(
      [...next.keys()].sort().map((name) => ({ id: name, body: JSON.stringify(next.get(name)) })),
    )
    if (!saved) return { ok: false, message: copy.main.modules.extensionApprovals.theApprovalCouldNotBe }
    entry.approvals.clear()
    for (const [name, value] of next) entry.approvals.set(name, value)
    return { ok: true }
  })
  entry.writes = run.catch(() => undefined)
  return run
}

/**
 * Hold an approval for each development folder that discovery found, under
 * its key, as the folder is now: loading one needs nobody's approval (owner
 * ruling 2026-12-13), but the workers, the frames and the host calls read
 * what an extension may do from its approval record. Unlike a person's
 * approval, the record is held at once and saved after, since the next read
 * of the folder writes it again if it is lost: whatever reads the extension
 * next finds the record beside it. A record that already matches is left as
 * it is.
 */
export function keepDevelopmentFolderApprovals(
  dataDir: string,
  folders: ReadonlyArray<{ key: string; record: ExtensionApprovalRecord }>,
): void {
  const entry = kept.get(resolve(dataDir))
  if (!entry) return
  const stale = folders.filter(({ key, record }) => {
    const held = entry.approvals.get(key)
    return held?.fingerprint !== record.fingerprint || held.devFolder !== record.devFolder
  })
  if (stale.length === 0) return
  for (const { key, record } of stale) entry.approvals.set(key, record)
  entry.writes = entry.writes
    .then(() =>
      entry.table.save(
        [...entry.approvals.keys()]
          .sort()
          .map((name) => ({ id: name, body: JSON.stringify(entry.approvals.get(name)) })),
      ),
    )
    .catch(() => undefined)
}

/**
 * The approvals as they stand now, for a check made at every host call: an
 * uninstall or a new approval holds at the next call.
 */
export function createExtensionApprovalReader(dataDir: string): () => ReadonlyMap<string, ExtensionApprovalRecord> {
  const key = resolve(dataDir)
  const none: ReadonlyMap<string, ExtensionApprovalRecord> = new Map()
  return () => kept.get(key)?.approvals ?? none
}
