import { posix, win32 } from 'node:path'

import { agentInstructionsItem } from '../../../packages/studio-protocol/src/agent-sync'
import { agentConfigDir, type AgentConfigContext, type AgentConfigRuntime } from '../platform/agent-config-dirs'

// Where each agent runtime keeps its own instructions file for every project,
// on this machine, for its own user. Sync reads and writes that file in
// place: it keeps no copy of its own that the agents are pointed at. The
// folder that holds it is the runtime's config folder for the agents that
// BuildDog starts (`agentConfigDir` in `../platform/agent-config-dirs.ts`),
// which is BuildDog's own folder for the runtime. That is on purpose: the file
// that sync carries is the one that BuildDog's agents read, and the person's
// own global file is left alone. Gemini CLI and Antigravity have no folder of
// their own in BuildDog yet, because their variable is not known, so their
// rows are still the global files.
//
// Each runtime is listed only where its documentation, or the way this app
// already reads that runtime's home, says where the file is:
//
// - Claude Code reads `CLAUDE.md` in its config folder.
// - Codex reads `AGENTS.md` in its home.
// - OpenCode reads `AGENTS.md` in its config folder.
// - Gemini CLI reads `GEMINI.md` in `~/.gemini`. Its settings can rename the
//   file; a person who did that points the runtime at it in Settings.
// - Antigravity reads `AGENTS.md` and `GEMINI.md` in `~/.gemini` (its rules
//   page lists both as global rules). `GEMINI.md` is already Gemini CLI's
//   row, and one file synced as two items would conflict with itself, so
//   Antigravity's row is `AGENTS.md`.
//
// The other runtimes BuildDog runs (Cursor, Grok, Kimi and the rest) are left
// out until their global file's place is documented.

/** What a path is resolved against: this machine's user and system. */
export type InstructionsPathContext = AgentConfigContext

export type InstructionsRuntime = {
  runtime: string
  /** The item it is synced as. */
  item: string
  fileName: string
  /** The runtime's own place for the file. */
  defaultPath(context: InstructionsPathContext): string
}

function pathsFor(platform: NodeJS.Platform): typeof posix {
  return platform === 'win32' ? win32 : posix
}

function runtime(name: string, fileName: string, folder: AgentConfigRuntime): InstructionsRuntime {
  return {
    runtime: name,
    item: agentInstructionsItem(name),
    fileName,
    defaultPath: (context) => pathsFor(context.platform).join(agentConfigDir(folder, context), fileName),
  }
}

/** Every runtime whose global instructions file is synced, in the order Settings lists them. */
export const INSTRUCTIONS_RUNTIMES: readonly InstructionsRuntime[] = [
  runtime('claude-code', 'CLAUDE.md', 'claude'),
  runtime('codex', 'AGENTS.md', 'codex'),
  runtime('opencode', 'AGENTS.md', 'opencode'),
  runtime('gemini', 'GEMINI.md', 'gemini'),
  runtime('antigravity', 'AGENTS.md', 'antigravity'),
]

/** The runtime an item is the instructions file of, or null. */
export function instructionsRuntimeOf(item: string): InstructionsRuntime | null {
  return INSTRUCTIONS_RUNTIMES.find((entry) => entry.item === item) ?? null
}

/**
 * A path a person typed for a runtime's file, read on this machine: `~` is
 * their home, and anything else must be absolute. Null for one that is not.
 */
export function readCustomPath(value: string, context: InstructionsPathContext): string | null {
  const path = pathsFor(context.platform)
  const trimmed = value.trim()
  if (!trimmed) return null
  const expanded =
    trimmed === '~'
      ? context.home
      : trimmed.startsWith('~/') || (context.platform === 'win32' && trimmed.startsWith('~\\'))
        ? path.join(context.home, trimmed.slice(2))
        : trimmed
  return path.isAbsolute(expanded) ? path.normalize(expanded) : null
}

/** The file a runtime's instructions are read from and written to: the person's choice, else the runtime's own. */
export function resolveInstructionsPath(
  entry: InstructionsRuntime,
  context: InstructionsPathContext,
  custom: string | null | undefined,
): string {
  const chosen = custom ? readCustomPath(custom, context) : null
  return chosen ?? entry.defaultPath(context)
}
