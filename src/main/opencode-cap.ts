import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join, relative } from 'node:path'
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
// Without a cap nothing here changes a launch.
//
// The Manual and Auto presets set OpenCode's global rules. OpenCode merges them
// into the person's, where a key keeps the place that it was first written in,
// and the last rule that matches wins. An agent's own rules come after all of
// the global ones. So under a cap:
//
// - The project's own configuration is left out: `opencode.json` and the
//   `.opencode` folder, which can define agents with looser rules and can name
//   a plugin, whose code runs as soon as a session opens. The variable that
//   does this leaves out the project's AGENTS.md as well, so that file is named
//   again.
// - A looser value that the person wrote, globally or for one of OpenCode's own
//   agents, is replaced by the preset's in the place where they wrote it.
// - A `deny` of the person's stays. The preset's wildcard would come after it
//   and take it away, so each agent is given the person's denials again.
// - Another agent of the person's that has rules of its own is a reason not to
//   start.
//
// Measured on 2026-12-31 against 1.18.32 and a preview of 2.0. The preview
// follows the variable, but does not read the AGENTS.md that is named again.

/** The agents that OpenCode comes with. */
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
  /** The person's own document in `OPENCODE_CONFIG_CONTENT`. */
  content?: string | undefined
  /** The person's own rules in `OPENCODE_PERMISSION`. */
  permission?: string | undefined
}

/** The person's configuration on this machine, given the environment that a launch starts from. */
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
    permission: env.OPENCODE_PERMISSION,
  }
}

/**
 * The variables of a launch of OpenCode in `cwd`, held to the cap, or why it
 * does not start. `launch` is what the launch sets, the preset's rules among
 * it, and comes back as it is without a cap. A setup of null is one that cannot
 * be read from here, which is not started: nothing says what its agents may do.
 */
export function opencodeUnderCap(
  cwd: string,
  setup: OpencodeSetup | null,
  launch: Readonly<Record<string, string>>,
  /** How the machine that OpenCode runs on names a file that this process opens. */
  named: (path: string) => string = (path) => path,
): { env: Record<string, string> } | { refused: string } {
  if (!capped()) return { env: { ...launch } }
  const words = copy.main.agentPolicy
  const organization = machinePolicy()!.organization
  if (!setup) return { refused: words.opencodeSetupNotReadable(organization, null) }
  const { documents, agents, loose: found } = readSetup(setup)
  if (found) {
    return {
      refused:
        'agent' in found
          ? words.opencodeAgentHasItsOwnRules(organization, found.agent)
          : words.opencodeSetupNotReadable(organization, found.unreadable),
    }
  }
  const preset = rulesOf(parseJsonWithComments(launch.OPENCODE_PERMISSION ?? ''))
  const own = documents.reduce((all, document) => mergeDeep(all, document), {})
  const globally = rulesFrom(own)
  const document = parseJsonWithComments(launch.OPENCODE_CONFIG_CONTENT ?? '') ?? {}
  // A tool that the preset does not name follows its wildcard, unless the person named it.
  const rules = { ...preset }
  for (const [tool, rule] of Object.entries(globally)) rules[tool] ??= held(rule, undefined)
  const content = parseJsonWithComments(setup.content ?? '') ?? {}
  const tables: Record<string, Record<string, unknown>> = {}
  for (const table of ['agent', 'mode'] as const) {
    for (const name of table === 'agent' ? new Set([...BUILT_IN, ...agents]) : Object.keys(record(own.mode))) {
      const agentRules = heldForAgent(
        rulesFrom(record(record(own[table])[name])),
        table === 'agent' ? globally : {},
        preset,
      )
      if (Object.keys(agentRules).length === 0) continue
      // The launch's document replaces the whole entry of an agent that the person's variable has.
      tables[table] = { ...tables[table], [name]: { ...record(record(content[table])[name]), permission: agentRules } }
    }
  }
  const instructions = projectInstructions(cwd).map(named)
  return {
    env: {
      ...launch,
      ...PROJECT_LEFT_OUT,
      OPENCODE_PERMISSION: JSON.stringify(rules),
      OPENCODE_CONFIG_CONTENT: JSON.stringify({
        ...document,
        permission: rules,
        ...tables,
        ...(instructions.length > 0
          ? { instructions: [...(Array.isArray(document.instructions) ? document.instructions : []), ...instructions] }
          : {}),
      }),
    },
  }
}

/** What one tool may do: an action, or one for each pattern, of which the last that matches counts. */
type Rule = string | Record<string, unknown>
type Rules = Record<string, Rule>

/** A rule of the person's with nothing looser than the preset's rule for that tool. */
function held(rule: Rule, preset: Rule = 'ask'): Rule {
  if (typeof rule === 'string') return STRICT.has(rule) ? rule : preset
  return Object.fromEntries(
    Object.entries(rule).map(([pattern, action]) => [
      pattern,
      STRICT.has(action) ? action : typeof preset === 'string' ? preset : (preset[pattern] ?? 'ask'),
    ]),
  )
}

const STRICT = new Set<unknown>(['ask', 'deny'])
const denies = (rule: Rule | undefined): boolean =>
  rule === 'deny' || (typeof rule === 'object' && Object.values(rule).includes('deny'))
const deniesAll = (rule: Rule | undefined): boolean => (typeof rule === 'object' ? rule['*'] : rule) === 'deny'

/**
 * The rules to lay over an agent's `own`, so that neither they nor the preset
 * take a denial away or go past the preset. Merging keeps the order that the
 * person wrote their own rules in, and puts the ones that are new here last.
 */
function heldForAgent(own: Rules, globally: Rules, preset: Rules): Rules {
  const rules: Rules = {}
  for (const [tool, rule] of Object.entries(own)) rules[tool] = held(rule, preset[tool])
  if (own['*'] !== undefined) {
    // It covers every global rule. One that allowed everything is the preset instead.
    if (own['*'] === 'allow') for (const [tool, rule] of Object.entries(preset)) rules[tool] ??= rule
    return rules
  }
  if (!Object.values(globally).some(denies)) return rules
  const all = deniesAll(globally['*'])
  for (const [tool, rule] of Object.entries(globally)) {
    const ownRule = own[tool]
    if (ownRule === undefined) {
      if (all || (tool !== '*' && (denies(rule) || preset[tool] === undefined))) rules[tool] = held(rule, preset[tool])
    } else if (typeof ownRule === 'object' && ownRule['*'] === undefined && typeof rule === 'object') {
      const denied = Object.entries(rule).filter(([path, action]) => action === 'deny' && ownRule[path] === undefined)
      rules[tool] = { ...(rules[tool] as Record<string, unknown>), ...Object.fromEntries(denied) }
    } else if (typeof ownRule === 'object' && ownRule['*'] === undefined && rule === 'deny') rules[tool] = 'deny'
  }
  return rules
}

/** A document's or an agent's rules, with its older `tools` table first, as OpenCode reads the two. */
function rulesFrom(settings: Record<string, unknown>): Rules {
  const tools = Object.entries(record(settings.tools)).map(([tool, on]) => [
    ['write', 'patch', 'multiedit'].includes(tool) ? 'edit' : tool,
    on ? 'allow' : 'deny',
  ])
  return mergeDeep(Object.fromEntries(tools), rulesOf(settings.permission)) as Rules
}

function rulesOf(value: unknown): Rules {
  return (typeof value === 'string' ? { '*': value } : record(value)) as Rules
}

function mergeDeep(under: Record<string, unknown>, over: Record<string, unknown>): Record<string, unknown> {
  const merged = { ...under }
  for (const [key, value] of Object.entries(over)) {
    const both = [merged[key], value].every((one) => typeof one === 'object' && one !== null && !Array.isArray(one))
    merged[key] = both ? mergeDeep(record(merged[key]), record(value)) : value
  }
  return merged
}

type Loose = { agent: string } | { unreadable: string }

/** The person's documents in the order that OpenCode reads them, the agents that they name, and what stops a launch. */
function readSetup({ folders, file, content, permission }: OpencodeSetup): {
  documents: Record<string, unknown>[]
  agents: string[]
  loose: Loose | null
} {
  const documents: Record<string, unknown>[] = []
  const agents: string[] = []
  const stop = (loose: Loose) => ({ documents, agents, loose })
  const inFolder = (folder: string) =>
    ['config.json', 'opencode.json', 'opencode.jsonc'].map((name) => join(folder, name))
  const [first, ...rest] = [...new Set(folders)]
  const paths = [...(first ? inFolder(first) : []), ...(file ? [file] : []), ...rest.flatMap(inFolder)]
  const sources = [
    ...paths.filter((path) => existsSync(path)).map((path) => ({ name: path, text: readText(path) })),
    ...(content ? [{ name: 'OPENCODE_CONFIG_CONTENT', text: content }] : []),
  ]
  for (const { name, text } of sources) {
    const document = text === null ? null : parseJsonWithComments(text)
    if (!document) return stop({ unreadable: name })
    const agent = looseInDocument(document)
    if (agent) return stop({ agent })
    documents.push(document)
    agents.push(...Object.keys(record(document.agent)), ...Object.keys(record(document.mode)))
  }
  if (permission) documents.push({ permission: parseJsonWithComments(permission) ?? {} })
  for (const folder of new Set(folders)) {
    for (const kind of ['agent', 'agents', 'mode', 'modes']) {
      for (const path of markdownFiles(join(folder, kind))) {
        const text = readText(path)
        if (text === null) return stop({ unreadable: path })
        // Only the block at the top holds settings. It is searched rather than
        // parsed: a word too many asks the person to look, and one too few
        // would let the agent start on rules of its own.
        const settings = /^\uFEFF?\s*---([\s\S]*?)(?:\n---|$)/u.exec(text)?.[1] ?? ''
        if (/(?:^|[\s{,"'])(?:permissions?|tools)["']?\s*:/u.test(settings)) return stop({ agent: path })
        agents.push(relative(join(folder, kind), path).replace(/\.md$/u, '').replaceAll('\\', '/'))
      }
    }
  }
  return { documents, agents, loose: null }
}

/** An agent whose rules cannot be held to the preset's. */
function looseInDocument(document: Record<string, unknown>): string | null {
  for (const key of ['agent', 'mode', 'agents']) {
    for (const [agent, settings] of Object.entries(record(document[key]))) {
      const keys = key !== 'agents' && BUILT_IN.has(agent) ? ['permissions'] : RULE_KEYS
      if (keys.some((rule) => Object.hasOwn(record(settings), rule))) return agent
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
