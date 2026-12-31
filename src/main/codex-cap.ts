import { readFileSync, realpathSync } from 'node:fs'
import { homedir } from 'node:os'
import { join, posix, win32 } from 'node:path'
import { globalAgentConfigDir, localAgentConfigContext } from '../server/platform/agent-config-dirs'
import { machinePolicy } from '../server/policy/machine-policy'
import { copy } from '../shared/copy'
import { policyAsksFirst } from './agent-policy'
import { projectInstructions } from './opencode-cap'

// Codex under the managed policy (docs/managed-policy.md): the cap on
// permissions first, and the variables that the policy pins at the end.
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

const pinnedNames = (): string[] => Object.keys(machinePolicy()?.limits?.agents?.env?.codex ?? {})

/** The folder that Codex uses when it is started with `env`. */
export function codexFolder(env: Readonly<Record<string, string | undefined>>): string {
  return globalAgentConfigDir('codex', localAgentConfigContext(homedir(), env))
}

/**
 * Why Codex does not start with this folder of its own, in words, or null when
 * it may. Codex reads a `.env` file there and lays it over the environment that
 * it was started with, so a name that the policy pins would get the person's
 * value. Codex ignores the names there that start with `CODEX_`, so those do no
 * harm. Only the names in the file are looked at, and no value leaves here.
 */
export function codexEnvFileRefusal(folder: string): string | null {
  const pinned = pinnedNames()
  if (pinned.length === 0) return null
  const file = join(folder, '.env')
  let text: string
  try {
    text = readFileSync(file, 'utf8')
  } catch {
    // There is none, or Codex cannot read it either.
    return null
  }
  const set = new Set([...text.matchAll(/^\s*(?:export\s+)?([\w.]+)\s*=/gmu)].map((match) => match[1]!.toUpperCase()))
  const both = pinned.filter((name) => !/^CODEX_/iu.test(name) && set.has(name.toUpperCase()))
  if (both.length === 0) return null
  return copy.main.agentPolicy.codexEnvFileSetsPinned(machinePolicy()!.organization, both, file)
}

/**
 * The options that make a terminal's Codex use the pinned variables: it would
 * otherwise join a background server that may have started without them.
 */
export function codexPinnedArgs(): string[] {
  return pinnedNames().length > 0 ? ['--no-daemon'] : []
}

function realPath(cwd: string): string {
  try {
    return realpathSync.native(cwd)
  } catch {
    return cwd
  }
}
