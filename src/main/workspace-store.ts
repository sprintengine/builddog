import { createHash } from 'node:crypto'
import { existsSync, lstatSync, mkdirSync, readFileSync, realpathSync, renameSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'

import { distroOfUncPath, toWslPath, wslToWindowsPath } from '../shared/host-paths'
import { isMachinePath } from '../shared/machine-paths'
import { slugify } from '../shared/paths'
import { LEGACY_STUDIO_HOME_DIR, STUDIO_HOME_DIR } from '../shared/data-folder-names'
import { PROJECTLESS_CHATS_DIR, projectlessScopeOf } from '../shared/projectless-chats'
import { repoRootFromWorktreePath } from '../shared/worktree-paths'
import { distributionHomeDirName, studioHomeDir } from './studio-home'
import { copy } from '../shared/copy'

// Where Studio keeps what it knows about a project: the chats' transcripts and
// tool output, the backlog's config and link cache, the browser pane's
// captures, downloads and recordings, and module storage. All of it lives in
// the person's home, `~/.builddog/workspaces/<slug>-<hash>/`, and none of
// it in the project's folder (owner ruling 2026-10-16): a folder Studio wrote
// into was one the person had to teach git to ignore, and a clone without that
// rule showed the app's state as changes.
//
// One store per PROJECT, not per checkout: a chat in a pool or agent worktree
// keeps its history in the project's store, so removing the worktree no
// longer takes the history with it, and every checkout of a project reads one
// backlog config. Chat ids are unique on their own, so transcripts from
// different checkouts share one `conversations/` folder without colliding.
//
// Synchronous on purpose: a browser download's save path has to be answered
// inside Electron's `will-download` handler, and a transcript's path is asked
// for on every append. Finding a worktree's project reads two small files and
// never runs git.

/** The stores' folder inside the app's folder in the home (`studio-home.ts`). */
export const WORKSPACE_STORES_DIR = 'workspaces'

/** What a store says about itself, so a person browsing the folder can tell which project it is. */
export const WORKSPACE_STORE_MANIFEST = 'workspace.json'

/**
 * The home folder the stores (and the project-less chats' folders) are kept
 * under. `SPRINTENGINE_STORE_HOME` moves it: the test setup points it at a
 * temporary folder, so no suite writes into the home of whoever runs it.
 */
export function studioStoreHome(): string {
  return process.env.SPRINTENGINE_STORE_HOME?.trim() || homedir()
}

/** `<home>/.builddog/workspaces`, or under `.sprintengine` while that folder has not moved. */
export function workspaceStoresRoot(home: string = studioStoreHome()): string {
  return join(studioHomeDir(home), WORKSPACE_STORES_DIR)
}

/** Forward slashes, so a key reads the same whichever separator spelled the path. */
function forward(path: string): string {
  return path.replace(/\\/g, '/')
}

/** The path as the file system spells it, where it exists; resolved lexically where it does not. */
function canonical(path: string): string {
  try {
    return realpathSync.native(path)
  } catch {
    return resolve(path)
  }
}

/**
 * The checkout a worktree was cut from, found the way git itself finds it:
 * a worktree's `.git` is a file naming its git directory, whose `commondir`
 * names the repository's own `.git`, which sits in the main checkout. A
 * submodule's `.git` file names a git directory with no `commondir`, and is a
 * project of its own. A bare repository's worktrees have no main checkout, so
 * the repository directory itself stands for the project.
 *
 * A worktree whose folder is gone (removed by the pool, or by hand) still
 * answers, from the container layout every Studio worktree is made in
 * (`<parent>/.sprintengine-worktrees/<repo>/<slug>`), so its history is found
 * in the same store it was written to.
 */
export function projectRootOf(root: string): string {
  const gitPath = join(root, '.git')
  let info
  try {
    info = lstatSync(gitPath)
  } catch {
    return containerProjectOf(root) ?? root
  }
  if (!info.isFile()) return root
  try {
    const pointer = /^gitdir:\s*(.+?)\s*$/m.exec(readFileSync(gitPath, 'utf8'))
    if (!pointer) return root
    const gitDir = resolve(root, pointer[1])
    let common: string
    try {
      common = resolve(gitDir, readFileSync(join(gitDir, 'commondir'), 'utf8').trim())
    } catch {
      return root
    }
    return basename(common) === '.git' ? dirname(common) : common
  } catch {
    return containerProjectOf(root) ?? root
  }
}

/** The project a path in a worktree container names, peeled through nested containers; null outside one. */
function containerProjectOf(root: string): string | null {
  let current: string | null = null
  for (let next = repoRootFromWorktreePath(root), depth = 0; next && depth < 8; depth += 1) {
    current = next
    next = repoRootFromWorktreePath(next)
  }
  return current
}

type Resolved = { project: string; store: string }

/**
 * A distribution's project, seen from Windows as `\\wsl.localhost\<distro>\…`.
 * Its store has to be the one the Studio server inside the distribution uses
 * for the same project, where its chats run: in the distribution's home, keyed
 * by the Linux path. The distribution is not asked (that is asynchronous, and
 * a synchronous read of the share holds main while it answers): the home is
 * the one the project sits under, `/home/<user>` or `/root`, which is where a
 * distribution's projects are. A project anywhere else keeps its store in this
 * computer's home; its chats, run inside the distribution, keep theirs there.
 */
function resolveWslShare(root: string, distro: string): Resolved {
  const linux = toWslPath(root)
  const project = containerProjectOf(linux) ?? linux
  const home = /^(\/home\/[^/]+|\/root)(?:\/|$)/u.exec(project)?.[1]
  const key = storeKey(project)
  if (!home) return { project: root, store: join(workspaceStoresRoot(), key) }
  // The distribution's server picks its folder by the same rule, from its
  // side, and says which when it is asked for its home. Until then the folder
  // has its old name. Nothing here looks across the share for it.
  const folder = distributionHomeDirName(distro)
  return {
    project: wslToWindowsPath(project, { distro }),
    store: wslToWindowsPath(`${home}/${folder}/${WORKSPACE_STORES_DIR}/${key}`, { distro }),
  }
}

/** `<slug>-<hash16>`: readable in a file browser, and unique to the project's canonical path. */
export function storeKey(canonicalProject: string): string {
  const spelled = forward(canonicalProject)
  const hash = createHash('sha256').update(spelled).digest('hex').slice(0, 16)
  const slug = slugify(spelled.split('/').filter(Boolean).at(-1)).slice(0, 40) || 'project'
  return `${slug}-${hash}`
}

/**
 * The file in the app's home folder that holds the key of the store that the
 * chats without a project share, when that key is not the one that
 * `projectlessStoreKey` would work out by itself (`keepProjectlessStoreKey`).
 */
export const PROJECTLESS_STORE_KEY_FILE = 'projectless-store-key'

/**
 * The key of the store that the chats without a project share. The database
 * names each chat's history by its store's key (`chatKey` in chat-logs.ts), so
 * the key must not change when the home folder moves, or the history of every
 * chat started before the move would be under a name that nothing asks for.
 *
 * Builds from before the move keyed it by the real path of
 * `~/.sprintengine/chats`. That is `<real home>/.sprintengine/chats` unless the
 * folder, or its `chats`, was a link to storage elsewhere. In that case the
 * move writes the old key into the home folder first, and it is read from
 * there. Otherwise the key is that of `<real home>/.sprintengine/chats`,
 * whatever the folder is called now.
 */
function projectlessStoreKey(root: string): string {
  const folder = dirname(resolve(root))
  try {
    const recorded = readFileSync(join(folder, PROJECTLESS_STORE_KEY_FILE), 'utf8').trim()
    if (/^[^\s/\\]{1,120}$/u.test(recorded)) return recorded
  } catch {
    // None was written: the key is worked out below.
  }
  return defaultProjectlessStoreKey(dirname(folder))
}

function defaultProjectlessStoreKey(home: string): string {
  return storeKey(join(canonical(home), LEGACY_STUDIO_HOME_DIR, PROJECTLESS_CHATS_DIR))
}

/**
 * Before the home folder moves, write down the key that the chats without a
 * project had their store under, when it is not the one that would be worked
 * out after the move. That is when `~/.sprintengine`, or its `chats` folder, is
 * a link to storage elsewhere. The file goes in the old folder, so it moves
 * with it. Returns whether a key was written.
 */
export function keepProjectlessStoreKey(home: string): boolean {
  const legacy = join(home, LEGACY_STUDIO_HOME_DIR)
  const chats = join(legacy, PROJECTLESS_CHATS_DIR)
  const file = join(legacy, PROJECTLESS_STORE_KEY_FILE)
  try {
    if (!existsSync(chats) || existsSync(file)) return false
    // Moved already: the old path leads into the new folder.
    if (existsSync(join(home, STUDIO_HOME_DIR)) && canonical(legacy) === canonical(join(home, STUDIO_HOME_DIR)))
      return false
    const before = storeKey(canonical(chats))
    if (before === defaultProjectlessStoreKey(home)) return false
    writeFileSync(file, `${before}\n`, 'utf8')
    return true
  } catch {
    return false
  }
}

const resolved = new Map<string, Resolved>()
const MAX_RESOLVED = 1024

function resolveStore(root: string): Resolved {
  const distro = process.platform === 'win32' ? distroOfUncPath(root) : null
  // Keyed by the home too, so a test that moves it between cases is answered
  // afresh. A distribution's project is keyed by the name of the app's folder
  // in its home as well: that name is known only once the distribution's
  // server has said it, and a store resolved before then must not outlive it.
  const cacheKey = `${studioStoreHome()}\0${distro ? `${distributionHomeDirName(distro)}\0` : ''}${root}`
  const known = resolved.get(cacheKey)
  if (known) return known
  if (!root.trim() || isMachinePath(root) || !isAbsolute(root)) {
    throw new Error(copy.main.workspaceStore.aWorkspaceStoreIsKept(JSON.stringify(root)))
  }
  let answer: Resolved
  if (distro) {
    answer = resolveWslShare(root, distro)
  } else {
    // A chat started without a project runs in a folder of its own under the
    // "No project" root, which plays the project (projectless-chats.ts): they
    // share its one store rather than each making one.
    const projectless = projectlessScopeOf(root)
    const project = canonical(projectless ?? projectRootOf(resolve(root)))
    const key = projectless ? projectlessStoreKey(projectless) : storeKey(project)
    answer = { project, store: join(workspaceStoresRoot(), key) }
  }
  if (resolved.size >= MAX_RESOLVED) resolved.clear()
  resolved.set(cacheKey, answer)
  return answer
}

/** The project a workspace or worktree root keeps its store for: its main checkout, canonical. */
export function workspaceStoreProject(root: string): string {
  return resolveStore(root).project
}

/** `~/.builddog/workspaces/<slug>-<hash16>` for a project folder or any worktree of it. Pure: nothing is made. */
export function workspaceStoreRoot(root: string): string {
  return resolveStore(root).store
}

/** An absolute path inside a workspace's store. */
export function workspaceStorePath(root: string, ...segments: string[]): string {
  return join(workspaceStoreRoot(root), ...segments)
}

/** The store a path lies in, when it lies in one: `<stores>/<key>` for anything at or below it. */
export function storeRootContaining(path: string): string | null {
  const stores = workspaceStoresRoot()
  const rel = relative(stores, resolve(path))
  if (!rel || rel.startsWith('..') || isAbsolute(rel)) return null
  return join(stores, rel.split(sep)[0])
}

// --- Making a store, and its one-time move ---------------------------------

type StoreManifest = { schemaVersion: 1; projectRoot: string; aliases: string[] }

const ensured = new Set<string>()
const MAX_ALIASES = 64

/**
 * Records the folder a store was reached from beside the project it is kept
 * for. Written once per folder per run; a manifest that will not parse is
 * replaced, since nothing reads it but a person.
 */
function noteAlias(store: string, project: string, alias: string): void {
  const file = join(store, WORKSPACE_STORE_MANIFEST)
  let manifest: StoreManifest = { schemaVersion: 1, projectRoot: project, aliases: [] }
  try {
    const parsed = JSON.parse(readFileSync(file, 'utf8')) as Partial<StoreManifest>
    if (Array.isArray(parsed.aliases)) {
      manifest = { ...manifest, aliases: parsed.aliases.filter((entry) => typeof entry === 'string') }
    }
  } catch {
    // Missing or unreadable: written afresh below.
  }
  const aliases = new Set(manifest.aliases)
  if (alias !== project) aliases.add(alias)
  const next: StoreManifest = { ...manifest, aliases: [...aliases].slice(-MAX_ALIASES) }
  const text = `${JSON.stringify(next, null, 2)}\n`
  try {
    if (readFileSync(file, 'utf8') === text) return
  } catch {
    // Not there yet.
  }
  const temp = `${file}.${process.pid}.tmp`
  writeFileSync(temp, text, 'utf8')
  renameSync(temp, file)
}

/**
 * Makes a workspace's store and returns its root. The first time a folder is
 * seen this run, the store's manifest notes it.
 */
export function ensureWorkspaceStore(root: string): string {
  const target = resolveStore(root)
  const seen = `${target.store}\0${root}`
  if (ensured.has(seen)) return target.store
  mkdirSync(target.store, { recursive: true })
  try {
    noteAlias(target.store, target.project, root)
  } catch {
    // The manifest is for a person reading the folder; the store works without it.
  }
  ensured.add(seen)
  return target.store
}

/** The store, made: what a reader or writer awaits before it touches a file there. */
export async function workspaceStoreReady(root: string): Promise<string> {
  return storeRootContaining(root) ?? ensureWorkspaceStore(root)
}

/** Makes `<store>/<segments…>` and returns it. */
export async function ensureWorkspaceStoreDir(root: string, ...segments: string[]): Promise<string> {
  const dir = join(await workspaceStoreReady(root), ...segments)
  mkdirSync(dir, { recursive: true })
  return dir
}

/**
 * `ensureWorkspaceStoreDir` for a caller that has to answer before it
 * returns: Electron takes a download's save path only inside its
 * `will-download` handler.
 */
export function ensureWorkspaceStoreDirSync(root: string, ...segments: string[]): string {
  const dir = join(ensureWorkspaceStore(root), ...segments)
  mkdirSync(dir, { recursive: true })
  return dir
}

/**
 * The root a conversation file is confined to. A chat's own files — its
 * transcript, tool output, receipts, the thread index — are in its
 * workspace's store; a path there is confined to the store (made first). Any other path is confined to the root as
 * given, which is how a caller that keeps its files in the folder itself, and
 * every test written before the store, still reads them.
 */
export async function conversationConfinementRoot(root: string, path: string): Promise<string> {
  const containing = storeRootContaining(path)
  if (!containing) return root
  if (storeRootContaining(root) === containing) return workspaceStoreReady(root)
  try {
    if (workspaceStoreRoot(root) !== containing) return root
  } catch {
    return root
  }
  return workspaceStoreReady(root)
}
