import { randomBytes } from 'node:crypto'
import {
  chmod,
  copyFile,
  lstat,
  mkdir,
  readdir,
  readFile,
  readlink,
  rename,
  rm,
  stat,
  symlink,
  utimes,
  writeFile,
} from 'node:fs/promises'
import { constants, type Stats } from 'node:fs'
import { posix, win32 } from 'node:path'

import type { AgentSyncHolds } from '../../../packages/studio-protocol/src/agent-sync'
import { STUDIO_PLUGIN_MARKETPLACE_NAME, studioClaudePluginKey } from '../../main/skills/studio-plugin'
import { STUDIO_MCP_SERVER_ID } from '../../shared/product-identity'
import { importedText, jsonMergedUnder, rewriteHome, tomlMcpServerCount } from '../agent-sync/setup-files'
import type { SetupFileShape } from '../agent-sync/runtime-setups'
import {
  agentClaudeStateFile,
  agentConfigDir,
  agentConfigFolderInHome,
  builddogAgentConfigDir,
  globalAgentConfigDir,
  globalClaudeStateFile,
  type AgentConfigContext,
  type AgentConfigRuntime,
} from '../platform/agent-config-dirs'
import { writeFileAtomic } from '../platform/atomic-file'

// The one-time import of a person's existing setup: each runtime's global
// folder (`~/.claude`, `~/.codex` and the rest) copied into its folder in
// BuildDog's own setup, so that the agents that BuildDog starts keep the
// instructions, settings, skills, agents, commands, hooks, plugins and MCP
// servers that the person had. When it runs is decided in
// `agent-setup-import-service.ts`.
//
// Everything is copied except logins, history, sessions and caches, which
// each runtime's entry below leaves out by name. Claude's `.claude.json`
// comes whole, with the account that it names, so that Claude does not ask
// again about what the person has already answered. Token files do not:
// Codex's `auth.json`, and the `.credentials.json` where Claude keeps its
// login, and Codex its MCP servers' tokens, when there is no keyring (Linux,
// WSL and SSH machines). The person signs in once inside BuildDog.
//
// Full paths that point into the global folder are pointed at BuildDog's
// folder, in every text file that is copied: the hook entries in the
// settings, and the plugin records, which name the plugins' caches that are
// copied with them. The same is done for paths written from `~` or `$HOME`.
// BuildDog's own entries in the global files (its hooks, status line, plugin
// and MCP server, which earlier builds wrote there) are left out, and the ones
// that BuildDog's folder holds already are kept.
//
// Nothing that BuildDog's folder holds already is overwritten: the person may
// have used BuildDog before answering the first-run offer, and an import that
// failed part way is tried again at the next start. A file that is there
// stays. A file that BuildDog writes into as well (Claude's `settings.json`
// and `.claude.json`, Codex's `config.toml` and the rest that have a shape
// below) has the global values merged under its own, so a value that is
// already there wins.
//
// The global folder is only ever read. A symbolic link is copied as a link,
// never followed: a target inside the global folder is pointed at the same
// place in BuildDog's folder, and any other target is written out in full.

/** How the import reads and writes a file whose contents are more than its bytes. */
type ImportShape =
  | SetupFileShape
  /** Claude's `plugins/known_marketplaces.json`, without BuildDog's marketplace. */
  | 'claude-marketplaces'
  /** Claude's `plugins/installed_plugins.json`, without BuildDog's plugin. */
  | 'claude-plugins'
  /** Cursor's `cli-config.json`, without the account that it is signed in to. */
  | 'cursor-config'

type ImportSpec = {
  runtime: AgentConfigRuntime
  /** Names at the top of the global folder that hold logins, history, sessions or caches. */
  leaveOut?: RegExp
  /** The only names at the top of the global folder that are copied, for a runtime whose variable moves little. */
  only?: readonly string[]
  /** The files, by their path in the folder, that are read and written by their shape. */
  shaped?: Readonly<Record<string, ImportShape>>
  /** Its instructions file, for the count of what the folder holds. */
  instructions?: string
}

// Left out of every runtime's folder: token files, binaries, caches, logs,
// sessions, databases, locks and leftovers. A plugin's `node_modules` stays,
// because the plugin needs it.
const LEFT_OUT_EVERYWHERE =
  /^(?:\.credentials\.json|bin|cache|caches|logs?|tmp|\.tmp|sessions|telemetry|\.DS_Store|Thumbs\.db)$|\.(?:lock|log|tmp|bak|pid|sock|sqlite|sqlite-shm|sqlite-wal|db|db-shm|db-wal)$/iu

// What each runtime keeps in its folder besides its setup, read off the
// runtimes' own folders on 2026-12-14. OpenCode is not here: its agents read
// its global folder whatever BuildDog sets (agent-config-dirs.ts), so a copy
// would load each of its plugins twice. Gemini CLI and Antigravity are not
// either, because their agents keep their global folder.
const IMPORT_SPECS: readonly ImportSpec[] = [
  {
    runtime: 'claude',
    leaveOut:
      /^(?:projects|session-env|shell-snapshots|history\.jsonl|todos|tasks|file-history|plans|debug|paste-cache|image-cache|statsig|downloads|backups|ide|local|jobs|state|channels|usage-data|stats-cache\.json|mcp-needs-auth-cache\.json|daemon.*|\.last-.*)$/u,
    shaped: {
      'settings.json': 'claude-settings',
      // With `CLAUDE_CONFIG_DIR` set, the person's state file is inside the folder.
      '.claude.json': 'claude-state', // agent-config-dir-allow: the file inside Claude's own folder.
      'plugins/known_marketplaces.json': 'claude-marketplaces',
      'plugins/installed_plugins.json': 'claude-plugins',
    },
    instructions: 'CLAUDE.md',
  },
  {
    runtime: 'codex',
    leaveOut:
      /^(?:auth\.json|archived_sessions|history\.jsonl|shell_snapshots|generated_images|computer-use|packages|node_repl|app-server-.*|installation_id|models_cache\.json|mcp-oauth-locks|sqlite|pets|version\.json|\.codex-global-state.*|\..*_migration)$/u,
    shaped: { 'config.toml': 'toml-config' },
    instructions: 'AGENTS.md',
  },
  {
    runtime: 'grok',
    leaveOut:
      /^(?:auth\.json|active_sessions\.json|agent_id|memtrace|version\.json|\.metadata_version|docs|README\.md)$/u,
    shaped: { 'config.toml': 'toml-config' },
    instructions: 'AGENTS.md',
  },
  {
    runtime: 'kimi',
    leaveOut: /^(?:auth\.json|credentials|device_id|region|updates|workspaces\.json|migrations-.*)$/u,
    shaped: { 'config.toml': 'toml-config' },
    instructions: 'AGENTS.md',
  },
  // Cursor's variable moves only its CLI's settings and its sign-in: it reads
  // its MCP servers, hooks and skills from its folder in the home whatever the
  // variable says. So only the settings come, without the account.
  { runtime: 'cursor', only: ['cli-config.json'], shaped: { 'cli-config.json': 'cursor-config' } },
]

/**
 * Files up to this size are read, so that the paths in the ones that read as
 * UTF-8 text can be pointed at BuildDog's folder. Larger ones are cloned
 * where the file system can, and copied otherwise.
 */
const REWRITE_LIMIT = 2 * 1024 * 1024

type Paths = typeof posix

function pathsFor(context: AgentConfigContext): Paths {
  return context.platform === 'win32' ? win32 : posix
}

async function lstatOrNull(path: string): Promise<Stats | null> {
  try {
    return await lstat(path)
  } catch {
    return null
  }
}

async function readOrNull(path: string): Promise<string | null> {
  try {
    return await readFile(path, 'utf8')
  } catch {
    return null
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function parseObject(text: string | null): Record<string, unknown> | null {
  if (text === null) return null
  try {
    const parsed: unknown = JSON.parse(text)
    return isRecord(parsed) ? parsed : null
  } catch {
    return null
  }
}

/** A JSON file's text with a key taken out of the record at `at` (or of the file, when `at` is null). */
function withoutKey(text: string, at: string | null, key: string): string {
  const parsed = parseObject(text)
  if (!parsed) return text
  const record = at === null ? parsed : parsed[at]
  if (!isRecord(record) || !(key in record)) return text
  delete record[key]
  return `${JSON.stringify(parsed, null, 2)}\n`
}

/** A shaped file as it is written: the global file without what is not carried, merged under `local` when there is one. */
function shapedText(shape: ImportShape, global: string, local: string | null): string {
  const json = (theirs: string) => (local === null ? theirs : jsonMergedUnder(theirs, local))
  switch (shape) {
    case 'claude-marketplaces':
      return json(withoutKey(global, null, STUDIO_PLUGIN_MARKETPLACE_NAME))
    case 'claude-plugins':
      return json(withoutKey(global, 'plugins', studioClaudePluginKey()))
    case 'cursor-config':
      return json(withoutKey(global, null, 'authInfo'))
    default:
      return importedText(shape, global, local)
  }
}

/**
 * The runtime's two folders, when the agents in this context use BuildDog's
 * folder for it and the two are not the same folder: null in global mode, in
 * a container that BuildDog made, and for a runtime that is not imported.
 */
function foldersOf(spec: ImportSpec, context: AgentConfigContext): { from: string; to: string } | null {
  const to = builddogAgentConfigDir(spec.runtime, context)
  if (agentConfigDir(spec.runtime, context) !== to) return null
  const paths = pathsFor(context)
  const from = globalAgentConfigDir(spec.runtime, context)
  const inside = paths.relative(from, to)
  // BuildDog's folder inside the global one would be copied into itself.
  if (!inside || !(inside.startsWith('..') || paths.isAbsolute(inside))) return null
  return { from, to }
}

/**
 * Points every full path into the runtime's global folder at its folder in
 * BuildDog's setup, in the text of a file: written out, and, when the global
 * folder is the usual one in the home, written from `~` or `$HOME`.
 */
function folderRewriter(runtime: AgentConfigRuntime, context: AgentConfigContext, from: string, to: string) {
  const paths = pathsFor(context)
  const pairs: Array<[string, string]> = [[from, to]]
  const inHome = agentConfigFolderInHome(runtime)
  const toFromHome = paths.relative(context.home, to)
  if (
    paths.resolve(from) === paths.resolve(paths.join(context.home, ...inHome)) &&
    !toFromHome.startsWith('..') &&
    !paths.isAbsolute(toFromHome)
  ) {
    const fromRel = inHome.join('/')
    const toRel = toFromHome.split(paths.sep).join('/')
    for (const home of ['~', '$HOME', '${HOME}']) pairs.push([`${home}/${fromRel}`, `${home}/${toRel}`])
  }
  return (bytes: Buffer): Buffer => pairs.reduce((text, [a, b]) => rewriteHome(text, a, b), bytes)
}

type Job = {
  spec: ImportSpec
  /** The global folder and BuildDog's folder, for the targets of links. */
  from: string
  to: string
  paths: Paths
  platform: NodeJS.Platform
  rewrite: (bytes: Buffer) => Buffer
  copied: number
  failed: string[]
}

/**
 * Write one file into BuildDog's folder: by its shape, merged under the file
 * that is there; otherwise, only when nothing is there, with its paths
 * pointed at BuildDog's folder, or as its bytes.
 */
async function importFile(from: string, to: string, rel: string, info: Stats, job: Job): Promise<void> {
  const shape = job.spec.shaped?.[rel]
  const mode = info.mode & 0o777
  const existing = await lstatOrNull(to)
  if (shape) {
    if (existing && !existing.isFile()) return
    const global = job.rewrite(await readFile(from)).toString('utf8')
    const local = existing ? await readFile(to, 'utf8') : null
    const next = shapedText(shape, global, local)
    // A file that held only BuildDog's own entries leaves nothing to write.
    if (!next.trim() || next === local) return
    // In one step, so that an agent that starts meanwhile never reads half of it.
    await writeFileAtomic(to, next, { mode: existing ? existing.mode & 0o777 : mode })
    job.copied += 1
    return
  }
  if (existing) return
  const bytes = info.size <= REWRITE_LIMIT ? await readFile(from) : null
  const next = bytes ? job.rewrite(bytes) : null
  // Written under another name first, so that a write that fails leaves no
  // half file that a later import would take for a whole one.
  const part = `${to}.part-${randomBytes(4).toString('hex')}`
  try {
    if (bytes && next && next !== bytes) await writeFile(part, next, { mode })
    else await copyFile(from, part, constants.COPYFILE_FICLONE)
    await chmod(part, mode).catch(() => undefined)
    // The copy keeps the time that its text was written, which sync reads as the age of a first version.
    await utimes(part, info.atime, info.mtime).catch(() => undefined)
    if (await lstatOrNull(to)) return
    await rename(part, to)
  } finally {
    await rm(part, { force: true }).catch(() => undefined)
  }
  job.copied += 1
}

/**
 * Copy a link. Its target is read against the link's place in the global
 * folder: one inside the global folder is pointed at the same place in
 * BuildDog's folder, and any other is written out in full, so that a relative
 * link still reaches it from BuildDog's folder. On Windows a link to a folder
 * is a junction, which needs no Developer Mode and takes a full path.
 */
async function importLink(from: string, to: string, job: Job): Promise<void> {
  const { paths } = job
  const target = paths.resolve(paths.dirname(from), await readlink(from))
  const inside = paths.relative(job.from, target)
  const within = inside === '' || !(inside.startsWith('..') || paths.isAbsolute(inside))
  const next = within ? paths.join(job.to, inside) : target
  if (job.platform === 'win32') {
    const folder = (await stat(from).catch(() => null))?.isDirectory() === true
    await symlink(next, to, folder ? 'junction' : 'file')
  } else {
    await symlink(next, to)
  }
  job.copied += 1
}

/** Copy one entry of the global folder, and everything under it, into BuildDog's folder. */
async function importEntry(from: string, to: string, rel: string, job: Job, paths: Paths): Promise<void> {
  const info = await lstatOrNull(from)
  if (!info) return
  const existing = await lstatOrNull(to)
  // A link in BuildDog's folder (a skill that BuildDog linked in) stays, and is never written through.
  if (existing?.isSymbolicLink()) return
  try {
    if (info.isSymbolicLink()) {
      if (!existing) await importLink(from, to, job)
    } else if (info.isDirectory()) {
      // A file in BuildDog's folder where the global folder has a folder stays.
      if (existing && !existing.isDirectory()) return
      await mkdir(to, { recursive: true })
      for (const name of await readdir(from))
        await importEntry(paths.join(from, name), paths.join(to, name), `${rel}/${name}`, job, paths)
    } else if (info.isFile()) {
      if (existing?.isDirectory()) return
      await importFile(from, to, rel, info, job)
    }
  } catch (error) {
    job.failed.push(`${rel}: ${error instanceof Error ? error.message : String(error)}`)
  }
}

function specOf(runtime: AgentConfigRuntime): ImportSpec | null {
  return IMPORT_SPECS.find((spec) => spec.runtime === runtime) ?? null
}

function leftOut(spec: ImportSpec, name: string): boolean {
  if (spec.only) return !spec.only.includes(name)
  return LEFT_OUT_EVERYWHERE.test(name) || (spec.leaveOut?.test(name) ?? false)
}

/** What an import of one runtime did: how many files it wrote, and the ones that it could not, with why. */
export type SetupImportReport = { runtime: AgentConfigRuntime; copied: number; failed: string[] }

/**
 * Copy one runtime's global folder into its folder in BuildDog's setup, as
 * the notes at the top of this file say, beside what BuildDog's folder holds
 * already. Run again, it fills in only what is missing. Null for a runtime
 * that is not imported in this context.
 */
export async function importAgentSetup(
  runtime: AgentConfigRuntime,
  context: AgentConfigContext,
): Promise<SetupImportReport | null> {
  const spec = specOf(runtime)
  const folders = spec ? foldersOf(spec, context) : null
  if (!spec || !folders) return null
  const paths = pathsFor(context)
  const job: Job = {
    spec,
    from: folders.from,
    to: folders.to,
    paths,
    platform: context.platform,
    rewrite: folderRewriter(runtime, context, folders.from, folders.to),
    copied: 0,
    failed: [],
  }
  let names: string[] = []
  try {
    names = await readdir(folders.from)
  } catch {
    // No global folder: there is nothing of it to copy, unless it is Claude's
    // state file, which lives beside the folder.
    if (runtime !== 'claude' || !(await lstatOrNull(globalClaudeStateFile(context)))?.isFile()) return null
  }
  await mkdir(folders.to, { recursive: true })
  for (const name of names) {
    if (leftOut(spec, name)) continue
    await importEntry(paths.join(folders.from, name), paths.join(folders.to, name), name, job, paths)
  }
  // Claude keeps its state file beside its folder in the home, unless its
  // variable moved the folder, and then the walk above has copied it.
  if (runtime === 'claude') {
    const from = globalClaudeStateFile(context)
    const to = agentClaudeStateFile(context)
    const info = paths.dirname(from) === folders.from ? null : await lstatOrNull(from)
    if (info?.isFile()) {
      try {
        await importFile(from, to, '.claude.json', info, job) // agent-config-dir-allow: the shape's key for Claude's state file.
      } catch (error) {
        job.failed.push(`.claude.json: ${error instanceof Error ? error.message : String(error)}`) // agent-config-dir-allow: the state file's name, in a report.
      }
    }
  }
  return { runtime, copied: job.copied, failed: job.failed }
}

/** The runtimes that an import copies in this context: those whose agents use their folder in BuildDog's setup. */
export function importedRuntimes(context: AgentConfigContext): AgentConfigRuntime[] {
  return IMPORT_SPECS.filter((spec) => foldersOf(spec, context) !== null).map((spec) => spec.runtime)
}

async function countFolders(path: string): Promise<number> {
  try {
    const entries = await readdir(path, { withFileTypes: true })
    return entries.filter((entry) => (entry.isDirectory() || entry.isSymbolicLink()) && !entry.name.startsWith('.'))
      .length
  } catch {
    return 0
  }
}

/** One runtime whose global folder has something to import, with its folder and what it holds. */
export type GlobalSetup = { runtime: AgentConfigRuntime; folder: string; holds: AgentSyncHolds }

/**
 * What a runtime's global folder holds, counted for the first-run setup:
 * its instructions file, skills, plugins and MCP servers. Null when it holds
 * nothing to import, or the runtime is not imported in this context.
 */
export async function describeGlobalSetup(
  runtime: AgentConfigRuntime,
  context: AgentConfigContext,
): Promise<GlobalSetup | null> {
  const spec = specOf(runtime)
  const folders = spec ? foldersOf(spec, context) : null
  if (!spec || !folders) return null
  const paths = pathsFor(context)
  const names = await readdir(folders.from).catch(() => [] as string[])
  const kept = names.filter((name) => !leftOut(spec, name))
  const state = runtime === 'claude' ? parseObject(await readOrNull(globalClaudeStateFile(context))) : null
  if (kept.length === 0 && !state) return null
  const instructions = spec.instructions && kept.includes(spec.instructions) ? spec.instructions : null
  const skills = kept.includes('skills') ? await countFolders(paths.join(folders.from, 'skills')) : 0
  let plugins = 0
  let mcpServers = 0
  if (runtime === 'claude') {
    const enabled = parseObject(await readOrNull(paths.join(folders.from, 'settings.json')))?.enabledPlugins
    if (isRecord(enabled))
      plugins = Object.entries(enabled).filter(([key, on]) => on === true && key !== studioClaudePluginKey()).length
    if (isRecord(state?.mcpServers))
      mcpServers = Object.keys(state.mcpServers).filter((name) => name !== STUDIO_MCP_SERVER_ID).length
  } else if (spec.shaped?.['config.toml'] && kept.includes('config.toml')) {
    const text = await readOrNull(paths.join(folders.from, 'config.toml'))
    if (text) mcpServers = tomlMcpServerCount(importedText('toml-config', text, null))
  }
  return { runtime, folder: folders.from, holds: { instructions, skills, plugins, mcpServers } }
}
