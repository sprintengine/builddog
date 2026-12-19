import { posix, win32 } from 'node:path'

import { agentInstructionsItem, agentSetupItem } from '../../../packages/studio-protocol/src/agent-sync'
import {
  agentConfigDir,
  builddogAgentConfigDir,
  type AgentConfigContext,
  type AgentConfigRuntime,
} from '../platform/agent-config-dirs'

// What each agent runtime's setup is, for sync: the files in the runtime's
// folder in BuildDog's own setup (`~/.builddog/agents/<runtime>/`) that make
// it up. A version of a runtime's setup is taken over exactly these, so an
// edit, a new file or a deleted file each makes a new version. Nothing that
// holds a login, a history, a session or a cache is listed: those stay on the
// machine that made them.
//
// Sync reads and writes only these folders. A runtime whose agents do not use
// their BuildDog folder on this machine is not synced here, because its
// folder is then the person's own global one, which BuildDog never writes for
// sync. That covers Gemini CLI and Antigravity, whose variable for a config
// folder is not known, and every runtime in a container that BuildDog made
// (`agentConfigDir`).
//
// Each runtime is listed where its own documentation, or the way BuildDog
// already reads that runtime's folder, says where each thing is kept:
//
// - Claude Code keeps its instructions, settings, key bindings, skills,
//   agents, commands and hook scripts in its folder. Its plugins travel in
//   `settings.json` (`enabledPlugins` and `extraKnownMarketplaces`), from
//   which Claude installs them. The plugin records under `plugins/` point at
//   caches that only this machine has, so they stay on each machine. Its MCP
//   servers are in `.claude.json`, which also holds its login and its record
//   of each project, so only `mcpServers` of that file is synced. In
//   `skills/`, the `synced` folder is Claude's own download of the skills of
//   the signed-in account, which each machine fetches for itself, and `.trash`
//   is what it deleted. The download alone can be past the size limit, which
//   kept the whole setup, `CLAUDE.md` included, from syncing.
// - Codex keeps `AGENTS.md`, `config.toml` (its settings and MCP servers),
//   `prompts/` and `skills/`. The table of trusted projects in `config.toml`
//   names folders on one machine, so it stays on each machine.
// - OpenCode keeps `AGENTS.md`, `opencode.json` (its settings and MCP
//   servers) and `skills/`.
// - Grok keeps `AGENTS.md`, `config.toml` (its settings and MCP servers),
//   `skills/` and `agents/`. Its login is in `auth.json`.
//
// Cursor reads its MCP servers, hooks and skills from its folder in the home
// whatever its variable says, so its BuildDog folder holds nothing to sync.
// Kimi Code's `config.toml` can hold its providers' keys, so it is left out
// until a way to sync it without them is known.

/**
 * How a file's contents are read and written by sync, where they are more
 * than its bytes (see `setup-files.ts`). Each shape takes BuildDog's own
 * entries out when the file is offered, and keeps this machine's own when
 * one is applied.
 */
export type SetupFileShape =
  /** Claude's `settings.json`: BuildDog's hooks, status line and plugin entries are its own. */
  | 'claude-settings'
  /** Claude's `.claude.json`, of which only `mcpServers` is synced, without BuildDog's own server. */
  | 'claude-state'
  /** Codex's or Grok's `config.toml`: BuildDog's managed blocks and the trusted projects are each machine's. */
  | 'toml-config'
  /** OpenCode's `opencode.json`: BuildDog's own MCP server is its own. */
  | 'opencode-config'

/** One part of a setup: a file, or a folder with every file in it. */
export type SetupPart =
  | { kind: 'file'; path: string; shape?: SetupFileShape }
  /** `skills` marks the folder of skills, where a skill that BuildDog copied in is its own. */
  /** `leaves` names what is directly in the folder and is each machine's own, so is never read or written. */
  | { kind: 'folder'; path: string; skills?: true; leaves?: readonly string[] }

export type SyncRuntime = {
  /** The runtime as sync names it, as `claude-code`. */
  runtime: string
  /** Its folder in BuildDog's setup (`agent-config-dirs.ts`). */
  folder: AgentConfigRuntime
  /** The item its whole setup is. */
  item: string
  /** Its instructions file, which an older machine syncs as an item of its own. */
  instructions: { item: string; fileName: string }
  parts: readonly SetupPart[]
}

const file = (path: string, shape?: SetupFileShape): SetupPart =>
  shape ? { kind: 'file', path, shape } : { kind: 'file', path }
const folder = (path: string): SetupPart => ({ kind: 'folder', path })
const skills: Extract<SetupPart, { kind: 'folder' }> = { kind: 'folder', path: 'skills', skills: true }

function runtime(
  name: string,
  configFolder: AgentConfigRuntime,
  instructions: string,
  parts: SetupPart[],
): SyncRuntime {
  return {
    runtime: name,
    folder: configFolder,
    item: agentSetupItem(name),
    instructions: { item: agentInstructionsItem(name), fileName: instructions },
    parts: [file(instructions), ...parts],
  }
}

/** Every runtime whose setup is synced, in the order Settings lists them. */
export const SYNC_RUNTIMES: readonly SyncRuntime[] = [
  runtime('claude-code', 'claude', 'CLAUDE.md', [
    file('settings.json', 'claude-settings'),
    file('keybindings.json'),
    file('.claude.json', 'claude-state'), // agent-config-dir-allow: the file inside Claude's own folder.
    { ...skills, leaves: ['synced', '.trash'] },
    folder('agents'),
    folder('commands'),
    folder('hooks'),
  ]),
  runtime('codex', 'codex', 'AGENTS.md', [file('config.toml', 'toml-config'), folder('prompts'), skills]),
  runtime('opencode', 'opencode', 'AGENTS.md', [file('opencode.json', 'opencode-config'), skills]),
  runtime('grok', 'grok', 'AGENTS.md', [file('config.toml', 'toml-config'), skills, folder('agents')]),
]

/** The runtime whose whole setup an item is, or null. */
export function setupRuntimeOf(item: string): SyncRuntime | null {
  return SYNC_RUNTIMES.find((entry) => entry.item === item) ?? null
}

/** The runtime whose instructions file an item is, or null. */
export function instructionsRuntimeOf(item: string): SyncRuntime | null {
  return SYNC_RUNTIMES.find((entry) => entry.instructions.item === item) ?? null
}

/**
 * The runtime's folder in BuildDog's setup on this machine, or null when the
 * agents that BuildDog starts here do not use it (`agentConfigDir` answers
 * another folder), and so the runtime is not synced here.
 */
export function syncedFolder(entry: SyncRuntime, context: AgentConfigContext): string | null {
  const own = builddogAgentConfigDir(entry.folder, context)
  return agentConfigDir(entry.folder, context) === own ? own : null
}

/** The part of a setup that a file's path is in, or null for a path that no part holds. */
export function partOf(entry: SyncRuntime, path: string): SetupPart | null {
  const part = entry.parts.find((each) =>
    each.kind === 'file' ? path === each.path : path.startsWith(`${each.path}/`),
  )
  if (!part || (part.kind === 'folder' && part.leaves?.includes(path.slice(part.path.length + 1).split('/')[0]!)))
    return null
  return part
}

/** A path in a setup (with `/`) as a path on this machine. */
export function onDisk(root: string, path: string, platform: NodeJS.Platform): string {
  return (platform === 'win32' ? win32 : posix).join(root, ...path.split('/'))
}

/** A folder written from `~` when it is in the home, for Settings. */
export function fromHome(path: string, context: AgentConfigContext): string {
  const paths = context.platform === 'win32' ? win32 : posix
  const inside = paths.relative(context.home, path)
  if (!inside || inside.startsWith('..') || paths.isAbsolute(inside)) return path
  return `~/${inside.split(paths.sep).join('/')}`
}
