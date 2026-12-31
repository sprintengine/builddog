import { realpathSync } from 'node:fs'
import { posix, win32 } from 'node:path'
import { policyAsksFirst } from './agent-policy'
import { projectInstructions } from './opencode-cap'

// Codex under the managed policy's permission cap (docs/managed-policy.md).
//
// A repository can carry `.codex/rules`, which name commands that run outside
// Codex's sandbox without asking. Codex reads them in a folder that it trusts,
// and it trusts a folder by itself as soon as a chat at Auto opens there. So
// under a cap each launch says that the folder is not trusted. That outranks
// the person's saved answer and changes nothing in their configuration.
//
// Codex decides for each folder from the top of the project down to the one it
// runs in, by the folder's real path. So every folder above is named as well.
//
// An untrusted project's AGENTS.md is not read either, so the agent is told
// where it is. Measured on 0.179.0 on 2026-12-31, in chats and in terminals,
// also where Codex's background server already ran.

/** The options that make Codex treat the project as untrusted under a cap; none without one. */
export function codexCapArgs(cwd: string, onWsl?: (path: string) => string): string[] {
  if (!policyAsksFirst()) return []
  const path = onWsl || process.platform !== 'win32' ? posix : win32
  const folders = [onWsl ? onWsl(cwd) : realPath(cwd)]
  while (path.dirname(folders[0]!) !== folders[0]) folders.unshift(path.dirname(folders[0]!))
  const table = folders.map((folder) => `${JSON.stringify(folder)}={trust_level="untrusted"}`)
  return ['-c', `projects={${table.join(',')}}`]
}

/** What tells the agent under a cap where the project's instructions are, or null when there is nothing to tell. */
export function codexProjectNote(cwd: string, named: (path: string) => string = (path) => path): string | null {
  const files = policyAsksFirst() ? projectInstructions(cwd, ['AGENTS.md']).map(named) : []
  if (files.length === 0) return null
  // not-copy: an instruction for the model, which no window shows.
  return `This project's instructions for agents are in ${files.join(' and ')}. Read them before you start, and follow them.`
}

function realPath(cwd: string): string {
  try {
    return realpathSync.native(cwd)
  } catch {
    return cwd
  }
}
