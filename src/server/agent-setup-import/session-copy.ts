import { randomBytes } from 'node:crypto'
import { cp, readdir, rename, rm, stat } from 'node:fs/promises'
import { posix, win32 } from 'node:path'

import {
  agentConfigDir,
  agentConfigFolderInHome,
  agentConfigRuntimeOfCli,
  agentConfigVariable,
  builddogAgentConfigDir,
  globalAgentConfigDir,
  type AgentConfigContext,
  type AgentConfigRuntime,
} from '../platform/agent-config-dirs'
import type { AgentSetupMode } from '../../../packages/studio-protocol/src/agent-sync'

// One saved session of an agent, copied from the runtime's global folder into
// its folder in BuildDog's own setup, so that a chat from before BuildDog had
// its own folders resumes there with its history.
//
// It runs before the agent starts: on an upgrade for the chats of the last
// week, the first time an older chat resumes, and for each session that the
// conversation import brings in. The global folder is only read, and only the
// one session is copied: a whole history can be many gigabytes.
//
// Only the runtimes whose sessions move with their folder are listed. Claude
// Code keeps a session as `projects/<folder>/<id>.jsonl`, with the transcripts
// of the agents that it spawned and its long tool results in a folder of the
// same name beside it. Codex keeps one rollout file per session, under
// `sessions/<year>/<month>/<day>/` or in `archived_sessions/`, whose name ends
// in the session's id. Grok keeps a folder per session under
// `sessions/<folder>/`. OpenCode and Cursor keep their sessions where their
// variables do not reach (OpenCode's data folder, and Cursor's folder in the
// home), so their chats find them as before. Kimi Code's sessions were not
// found on the machine that this was built on, so they are left out until
// their place is known.

/** What became of one session. */
export type SessionCopyResult =
  /** It was in the global folder, and is in BuildDog's folder now. */
  | 'copied'
  /** BuildDog's folder had it already. */
  | 'present'
  /** Neither folder has it. */
  | 'missing'
  /** It was last written before the time asked about, so it was left where it is. */
  | 'older'
  /** The runtime's sessions stay where they are in this context, so nothing is copied. */
  | 'stays'

/** A session id that is safe in a path and in a shell line: a UUID or something like one. */
const SESSION_ID = /^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/u

type Paths = typeof posix

/**
 * Finds a session's entries under a runtime's folder, as paths with `/` from
 * the folder. The main entry comes last, because its presence is how a copy
 * is known to be whole. Empty when the folder does not have the session.
 */
type SessionStore = (root: string, id: string, paths: Paths) => Promise<string[]>

async function names(path: string): Promise<string[]> {
  try {
    return await readdir(path)
  } catch {
    return []
  }
}

async function kindOf(path: string): Promise<'file' | 'folder' | null> {
  try {
    const info = await stat(path)
    return info.isFile() ? 'file' : info.isDirectory() ? 'folder' : null
  } catch {
    return null
  }
}

const claudeStore: SessionStore = async (root, id, paths) => {
  for (const folder of await names(paths.join(root, 'projects'))) {
    const base = paths.join(root, 'projects', folder)
    if ((await kindOf(paths.join(base, `${id}.jsonl`))) !== 'file') continue
    const beside = (await kindOf(paths.join(base, id))) === 'folder' ? [`projects/${folder}/${id}`] : []
    return [...beside, `projects/${folder}/${id}.jsonl`]
  }
  return []
}

const codexStore: SessionStore = async (root, id, paths) => {
  const isRollout = (name: string) => name.startsWith('rollout-') && name.endsWith(`-${id}.jsonl`)
  for (const name of await names(paths.join(root, 'archived_sessions')))
    if (isRollout(name)) return [`archived_sessions/${name}`]
  // Newest first, since a chat that resumes is more often a recent one.
  const newestFirst = async (path: string) => (await names(path)).sort().reverse()
  const sessions = paths.join(root, 'sessions')
  for (const year of await newestFirst(sessions))
    for (const month of await newestFirst(paths.join(sessions, year)))
      for (const day of await newestFirst(paths.join(sessions, year, month)))
        for (const name of await names(paths.join(sessions, year, month, day)))
          if (isRollout(name)) return [`sessions/${year}/${month}/${day}/${name}`]
  return []
}

const grokStore: SessionStore = async (root, id, paths) => {
  for (const folder of await names(paths.join(root, 'sessions')))
    if ((await kindOf(paths.join(root, 'sessions', folder, id))) === 'folder') return [`sessions/${folder}/${id}`]
  return []
}

const SESSION_STORES: Partial<Record<AgentConfigRuntime, SessionStore>> = {
  claude: claudeStore,
  codex: codexStore,
  grok: grokStore,
}

function pathsFor(context: AgentConfigContext): Paths {
  return context.platform === 'win32' ? win32 : posix
}

/**
 * The global folder and BuildDog's folder of a runtime whose sessions move
 * with its folder, or null where the agents in this context do not use
 * BuildDog's folder (global mode, a container, a runtime whose variable is not
 * known) or the runtime keeps its sessions elsewhere.
 */
function sessionFolders(
  runtime: AgentConfigRuntime,
  context: AgentConfigContext,
): { from: string; to: string; store: SessionStore } | null {
  const store = SESSION_STORES[runtime]
  if (!store) return null
  const to = builddogAgentConfigDir(runtime, context)
  if (agentConfigDir(runtime, context) !== to) return null
  const paths = pathsFor(context)
  const from = globalAgentConfigDir(runtime, context)
  if (paths.resolve(from) === paths.resolve(to)) return null
  return { from, to, store }
}

/** Whether BuildDog copies sessions of this agent CLI or provider into its own folder. */
export function sessionsMoveFor(cli: string): boolean {
  const runtime = agentConfigRuntimeOfCli(cli)
  return runtime !== null && SESSION_STORES[runtime] !== undefined
}

/**
 * Copy one session of `runtime` from its global folder into its folder in
 * BuildDog's setup, unless BuildDog's folder has it already. `newerThan`
 * leaves a session that was last written before that time where it is. Each
 * entry is copied under a name of its own and then renamed, so a copy cut
 * short is never taken for a whole one.
 */
export async function copyAgentSession(input: SessionCopyInput): Promise<SessionCopyResult> {
  const folders = sessionFolders(input.runtime, input.context)
  if (!folders) return 'stays'
  // Copies of one session run one after another. The background copy of the
  // last week and the copy when a chat resumes may ask for the same one, and
  // the later of them then finds the copy there and leaves it, with whatever
  // the agent has written into it since.
  const key = `${folders.to}\u0000${input.sessionId.trim()}`
  const run = (copying.get(key) ?? Promise.resolve()).catch(() => undefined).then(() => copySession(input, folders))
  copying.set(key, run)
  try {
    return await run
  } finally {
    if (copying.get(key) === run) copying.delete(key)
  }
}

type SessionCopyInput = {
  runtime: AgentConfigRuntime
  sessionId: string
  context: AgentConfigContext
  newerThan?: number
}

const copying = new Map<string, Promise<SessionCopyResult>>()

async function copySession(
  input: SessionCopyInput,
  folders: NonNullable<ReturnType<typeof sessionFolders>>,
): Promise<SessionCopyResult> {
  const id = input.sessionId.trim()
  if (!SESSION_ID.test(id)) return 'missing'
  const paths = pathsFor(input.context)
  if ((await folders.store(folders.to, id, paths)).length > 0) return 'present'
  const entries = await folders.store(folders.from, id, paths)
  if (entries.length === 0) return 'missing'
  const at = (root: string, entry: string) => paths.join(root, ...entry.split('/'))
  if (input.newerThan !== undefined) {
    const main = await stat(at(folders.from, entries[entries.length - 1]!))
    if (main.mtimeMs < input.newerThan) return 'older'
  }
  for (const entry of entries) {
    const target = at(folders.to, entry)
    const part = `${target}.part-${randomBytes(4).toString('hex')}`
    try {
      await cp(at(folders.from, entry), part, {
        recursive: true,
        preserveTimestamps: true,
        verbatimSymlinks: true,
      })
      // A folder that an earlier copy left half written is replaced whole.
      await rm(target, { recursive: true, force: true })
      await rename(part, target)
    } catch (error) {
      await rm(part, { recursive: true, force: true }).catch(() => undefined)
      throw error
    }
  }
  return 'copied'
}

function quoted(value: string): string {
  return `'${value.replace(/'/gu, `'\\''`)}'`
}

/**
 * The same copy as POSIX shell lines, for a terminal chat whose agent runs in
 * a WSL distribution, where the folders are in the distribution's home. They
 * run after `agentConfigShellLines` has set the runtime's variable to
 * BuildDog's folder there. Only Claude Code and Codex resume a terminal chat,
 * so only they have lines. None in global mode, or for an id that is not safe
 * to put in a shell line.
 */
export function agentSessionCopyShellLines(cli: string, sessionId: string, setup: AgentSetupMode): string[] {
  const runtime = agentConfigRuntimeOfCli(cli)
  const variable = runtime ? agentConfigVariable(runtime) : null
  const id = sessionId.trim()
  if (setup === 'global' || !runtime || !variable || !SESSION_ID.test(id)) return []
  const from = `"$HOME/${agentConfigFolderInHome(runtime).join('/')}"`
  const to = `"$${variable}"`
  if (runtime === 'claude') {
    const file = quoted(`${id}.jsonl`)
    return [
      `if ! ls ${to}/projects/*/${file} >/dev/null 2>&1; then for f in ${from}/projects/*/${file}; do [ -f "$f" ] || continue; d=${to}/projects/"$(basename "$(dirname "$f")")"; mkdir -p "$d" && { [ ! -d "\${f%.jsonl}" ] || cp -Rp "\${f%.jsonl}" "$d/"; } && cp -p "$f" "$d/"${quoted(`${id}.jsonl.part`)} && mv "$d/"${quoted(`${id}.jsonl.part`)} "$d/"${file}; break; done; fi`,
    ]
  }
  if (runtime === 'codex') {
    const name = quoted(`rollout-*-${id}.jsonl`)
    return [
      `if [ -z "$(find ${to}/sessions ${to}/archived_sessions -name ${name} 2>/dev/null | head -n 1)" ]; then f="$(find ${from}/sessions ${from}/archived_sessions -name ${name} 2>/dev/null | head -n 1)"; if [ -n "$f" ]; then r="\${f#${from}/}"; mkdir -p ${to}/"$(dirname "$r")" && cp -p "$f" ${to}/"$r.part" && mv ${to}/"$r.part" ${to}/"$r"; fi; fi`,
    ]
  }
  return []
}
