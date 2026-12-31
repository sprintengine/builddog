import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import {
  agentConfigDir,
  agentConfigVariable,
  globalAgentConfigDir,
  localAgentConfigContext,
} from '../server/platform/agent-config-dirs'
import { machinePolicy } from '../server/policy/machine-policy'
import { copy } from '../shared/copy'
import { policyPermissionCap } from '../shared/policy/policy-limits'

// OpenCode under the managed policy's permission cap (docs/managed-policy.md).
//
// OpenCode puts an agent's own permission rules after the global ones, and the
// last rule that matches wins. The Manual and Auto presets therefore give their
// rules to each agent that OpenCode comes with (`opencodeRules`, and the same in
// the plugin manifest). An agent with another name can still carry looser
// rules, and it can be the one that a session starts on. So under a cap:
//
// - The project's own configuration is left out: `opencode.json` and the
//   `.opencode` folder, which can define such agents and can name a plugin,
//   whose code runs as soon as a session opens. The variable that does this
//   leaves out the project's AGENTS.md as well, so that file is named again.
// - An agent in the person's own configuration that has rules of its own is a
//   reason not to start.
//
// Measured on 2026-12-31 against 1.18.32 and a preview of 2.0. The preview
// follows the variable, but does not read the AGENTS.md that is named again.

/** The agents that OpenCode comes with, which the presets give their rules to. */
const BUILT_IN = new Set(['build', 'plan', 'general', 'explore'])
const RULE_KEYS = ['permission', 'permissions', 'tools']
const PROJECT_LEFT_OUT = { OPENCODE_DISABLE_PROJECT_CONFIG: '1', OPENCODE_CONFIG_PROJECT_DISABLE: '1' }

/** Whether the policy holds agents here to a level that asks before some of what they do. */
function capped(): boolean {
  const cap = policyPermissionCap(machinePolicy())
  return cap === 'manual' || cap === 'auto'
}

/** The variables that leave a project's own OpenCode configuration out under a cap; none without one. */
export function opencodeProjectEnv(): Record<string, string> {
  return capped() ? { ...PROJECT_LEFT_OUT } : {}
}

/** Where OpenCode reads the person's own configuration, as this process opens it. */
export type OpencodeSetup = {
  folders: readonly string[]
  /** The one file that `OPENCODE_CONFIG` names. */
  file?: string | undefined
  /** The document in `OPENCODE_CONFIG_CONTENT`. */
  content?: string | undefined
}

/** The person's configuration on this machine, for a launch with this environment. */
export function localOpencodeSetup(
  env: Readonly<Record<string, string | undefined>>,
  setup?: Parameters<typeof localAgentConfigContext>[2],
): OpencodeSetup {
  const context = localAgentConfigContext(homedir(), env, setup)
  const named = env[agentConfigVariable('opencode')!]
  return {
    folders: [
      globalAgentConfigDir('opencode', context),
      agentConfigDir('opencode', context),
      join(homedir(), '.opencode'),
      ...(named ? [named] : []),
    ],
    file: env.OPENCODE_CONFIG,
    content: env.OPENCODE_CONFIG_CONTENT,
  }
}

/**
 * What a launch of OpenCode in `cwd` adds to its environment under the cap, or
 * why it does not start. Adds nothing without a cap. A setup of null is one
 * that cannot be read from here, which is not started: nothing says what its
 * agents may do.
 */
export function opencodeUnderCap(
  cwd: string,
  setup: OpencodeSetup | null,
  /** How the machine that OpenCode runs on names a file that this process opens. */
  named: (path: string) => string = (path) => path,
): { env: Record<string, string> } | { refused: string } {
  if (!capped()) return { env: {} }
  const words = copy.main.agentPolicy
  const organization = machinePolicy()!.organization
  if (!setup) return { refused: words.opencodeSetupNotReadable(organization, null) }
  const found = looseAgent(setup)
  if (found) {
    return {
      refused:
        'agent' in found
          ? words.opencodeAgentHasItsOwnRules(organization, found.agent)
          : words.opencodeSetupNotReadable(organization, found.unreadable),
    }
  }
  const instructions = projectInstructions(cwd).map(named)
  return {
    env: {
      ...PROJECT_LEFT_OUT,
      ...(instructions.length > 0 ? { OPENCODE_CONFIG_CONTENT: JSON.stringify({ instructions }) } : {}),
    },
  }
}

type Loose = { agent: string } | { unreadable: string }

function looseAgent({ folders, file, content }: OpencodeSetup): Loose | null {
  const documents = [
    ...[...new Set(folders)].flatMap((folder) =>
      ['config.json', 'opencode.json', 'opencode.jsonc'].map((name) => join(folder, name)),
    ),
    ...(file ? [file] : []),
  ]
  for (const path of documents) {
    if (!existsSync(path)) continue
    const found = looseInDocument(readText(path), path)
    if (found) return found
  }
  if (content) {
    const found = looseInDocument(content, 'OPENCODE_CONFIG_CONTENT')
    if (found) return found
  }
  for (const folder of new Set(folders)) {
    for (const kind of ['agent', 'agents', 'mode', 'modes']) {
      for (const path of markdownFiles(join(folder, kind))) {
        const text = readText(path)
        if (text === null) return { unreadable: path }
        // Only the block at the top holds settings. It is searched rather than
        // parsed: a word too many asks the person to look, and one too few
        // would let the agent start on rules of its own.
        const settings = /^\uFEFF?\s*---([\s\S]*?)(?:\n---|$)/u.exec(text)?.[1] ?? ''
        if (/(?:^|[\s{,"'])(?:permissions?|tools)["']?\s*:/u.test(settings)) return { agent: path }
      }
    }
  }
  return null
}

function looseInDocument(text: string | null, name: string): Loose | null {
  const document = text === null ? null : parseJsonWithComments(text)
  if (!document) return { unreadable: name }
  for (const key of ['agent', 'mode', 'agents']) {
    for (const [agent, settings] of Object.entries(record(document[key]))) {
      // The presets' own rules win for these, in the tables that they are given in.
      if (key !== 'agents' && BUILT_IN.has(agent)) continue
      if (RULE_KEYS.some((rule) => Object.hasOwn(record(settings), rule))) return { agent }
    }
  }
  return null
}

function record(value: unknown): Record<string, unknown> {
  return typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {}
}

/** OpenCode's own files may hold comments and trailing commas. An empty one holds nothing. */
function parseJsonWithComments(text: string): Record<string, unknown> | null {
  const plain = text
    .replace(/^\uFEFF/u, '')
    .replace(/"(?:\\.|[^"\\])*"|\/\/[^\n]*|\/\*[\s\S]*?\*\//gu, (part) => (part.startsWith('"') ? part : ' '))
    .replace(/"(?:\\.|[^"\\])*"|,(?=\s*[}\]])/gu, (part) => (part === ',' ? '' : part))
  if (!plain.trim()) return {}
  try {
    const parsed: unknown = JSON.parse(plain)
    return typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : null
  } catch {
    return null
  }
}

function readText(path: string): string | null {
  try {
    return readFileSync(path, 'utf8')
  } catch {
    return null
  }
}

function markdownFiles(folder: string): string[] {
  if (!existsSync(folder)) return []
  return readdirSync(folder, { recursive: true, encoding: 'utf8' })
    .filter((name) => name.endsWith('.md'))
    .map((name) => join(folder, name))
}

/** The project's AGENTS.md files, from the top of the checkout down to `cwd`, or its CLAUDE.md files where it has none. */
function projectInstructions(cwd: string): string[] {
  const folders = [cwd]
  while (!existsSync(join(folders[0]!, '.git'))) {
    const parent = dirname(folders[0]!)
    // Outside a checkout, only the folder itself is the project.
    if (parent === folders[0]) {
      folders.splice(0, folders.length, cwd)
      break
    }
    folders.unshift(parent)
  }
  for (const name of ['AGENTS.md', 'CLAUDE.md']) {
    const files = folders.map((folder) => join(folder, name)).filter((path) => existsSync(path))
    if (files.length > 0) return files
  }
  return []
}
