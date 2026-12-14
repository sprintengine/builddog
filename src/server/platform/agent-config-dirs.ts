import { mkdirSync } from 'node:fs'
import { homedir } from 'node:os'
import { posix, win32 } from 'node:path'

import { LOGINS_ENV } from '../../main/environments/container/container-logins'
import { studioHomeDirName } from '../../main/studio-home'
import { LEGACY_STUDIO_HOME_DIR, STUDIO_HOME_DIR } from '../../shared/data-folder-names'
import type { AgentSetupMode } from '../../../packages/studio-protocol/src/agent-sync'
import { machineAgentSetup } from './agent-setup-mode'

// Where each agent runtime that BuildDog starts keeps its config folder.
//
// This module is the one place that knows a runtime's folder. Every part of
// the app that reads or writes in one asks here, and
// `scripts/lint-agent-config-dirs.mjs` refuses a new path that is built
// another way. That keeps every runtime moving together when the folder
// changes.
//
// Two questions are answered:
//
// - `agentConfigDir`: the folder for agents that BuildDog starts, which is
//   BuildDog's own: `~/.builddog/agents/<runtime>` (`builddogAgentConfigDir`).
//   It is the one that almost every caller wants. On a machine that uses the
//   person's global setup instead (`AgentSetupMode`, in the context), it is
//   the global folder.
// - `globalAgentConfigDir`: the person's own folder, which the runtime uses
//   when it is started outside BuildDog (`~/.claude`, `~/.codex` and the
//   rest). Only code that reads the person's own setup, such as an import of
//   their history or their MCP servers, or that takes out what an earlier
//   build wrote there, asks for it.
//
// Every launch points the agent at its folder through the runtime's own
// variable, and `agentConfigLaunchEnv` is the one place that says which
// variables a launch sets. A runtime whose variable is not known keeps its
// global folder, because no launch can move it. In global mode a launch sets
// none, so the agent behaves as it does in the person's terminal.
//
// The mode is read here and nowhere else: a caller passes the context, and
// `localAgentConfigContext` fills in this machine's mode unless the caller
// names a chat's own.
//
// Every answer is worked out from a context of home folder, environment and
// platform rather than from this process, so the same code answers for a WSL
// distribution, an SSH machine or a container as well as for this machine.

/** The runtimes whose config folder BuildDog knows, named as their folders in `~/.builddog/agents/` are. */
export const AGENT_CONFIG_RUNTIMES = [
  'claude',
  'codex',
  'opencode',
  'cursor',
  'grok',
  'kimi',
  'gemini',
  'antigravity',
] as const

export type AgentConfigRuntime = (typeof AGENT_CONFIG_RUNTIMES)[number]

/** What a folder is worked out against: the user and system of the machine that the runtime runs on. */
export type AgentConfigContext = {
  home: string
  env: Readonly<Record<string, string | undefined>>
  platform: NodeJS.Platform
  /** Which setup the agents use: BuildDog's own unless this says `global`. */
  setup?: AgentSetupMode
}

/** Whether the agents in this context use the person's global folders rather than BuildDog's own. */
function usesGlobalSetup(context: AgentConfigContext): boolean {
  return context.setup === 'global'
}

type FolderRule = {
  /**
   * The variable that the runtime reads for its config folder, which BuildDog
   * will set at launch. Null while it is not known.
   */
  variable: string | null
  /** The folder in the home that the runtime uses when nothing in the environment moves it. */
  inHome: readonly string[]
  /**
   * Where the runtime's global folder is, given the person's own environment.
   * Absent for the runtimes whose variable moves the folder outright: for
   * those, a value of the variable is the folder, and otherwise it is `inHome`.
   */
  global?: (context: AgentConfigContext, path: typeof posix) => string
  /**
   * True for a runtime whose variable moves only the CLI's own settings and
   * sign-in, while it still reads its skills, MCP servers and hooks from its
   * folder in the home (checked with `scripts/check-agent-config-dirs.mjs`).
   * BuildDog puts nothing of those in the runtime's BuildDog folder, where it
   * would never be read.
   */
  homeForTheRest?: true
}

const FOLDERS: Readonly<Record<AgentConfigRuntime, FolderRule>> = {
  // Also the folder of the kimi-claude and zai runtimes, which run the same
  // `claude` binary against another endpoint.
  claude: { variable: 'CLAUDE_CONFIG_DIR', inHome: ['.claude'] },
  codex: { variable: 'CODEX_HOME', inHome: ['.codex'] },
  // OpenCode's variable may add its folder to the global one rather than
  // replace it, so a value of it in the person's environment does not move
  // their global folder. That folder follows `XDG_CONFIG_HOME`, as OpenCode
  // reads it.
  opencode: {
    variable: 'OPENCODE_CONFIG_DIR',
    inHome: ['.config', 'opencode'],
    global: ({ home, env }, path) =>
      path.join(setting(env, 'XDG_CONFIG_HOME') ?? path.join(home, '.config'), 'opencode'),
  },
  // The folder where Cursor's agent keeps its settings, hooks, MCP servers and
  // skills. Its variable moves only the settings and the sign-in: the CLI
  // reads the rest from `.cursor` in the home whatever the variable says.
  cursor: { variable: 'CURSOR_CONFIG_DIR', inHome: ['.cursor'], homeForTheRest: true },
  grok: { variable: 'GROK_HOME', inHome: ['.grok'] },
  kimi: { variable: 'KIMI_CODE_HOME', inHome: ['.kimi-code'] },
  // Neither runtime's variable for its config folder is known yet: neither
  // was installed on the machine that this was checked on. Gemini CLI and
  // Antigravity both keep their global files in `~/.gemini`.
  gemini: { variable: null, inHome: ['.gemini'] },
  antigravity: { variable: null, inHome: ['.gemini'] },
}

// The id of each agent CLI and provider that BuildDog starts
// (`resources/plugins/*/plugin.json`), and the runtime whose folder it uses.
// Muse is left out because BuildDog does not start it yet: it declares no
// agent state, and its config folder is not documented.
const RUNTIME_OF_CLI: Readonly<Record<string, AgentConfigRuntime>> = {
  'claude-code': 'claude',
  'claude-agent': 'claude',
  'kimi-claude': 'claude',
  zai: 'claude',
  codex: 'codex',
  'codex-agent': 'codex',
  opencode: 'opencode',
  'opencode-agent': 'opencode',
  cursor: 'cursor',
  'cursor-agent': 'cursor',
  grok: 'grok',
  'grok-agent': 'grok',
  'kimi-code': 'kimi',
  'kimi-code-agent': 'kimi',
  antigravity: 'antigravity',
  'antigravity-agent': 'antigravity',
}

function pathsFor(platform: NodeJS.Platform): typeof posix {
  return platform === 'win32' ? win32 : posix
}

function setting(env: AgentConfigContext['env'], name: string): string | null {
  const value = env[name]?.trim()
  return value ? value : null
}

/** Whether a name, such as a skill harness's id, is one of the runtimes here. */
export function isAgentConfigRuntime(name: string): name is AgentConfigRuntime {
  return (AGENT_CONFIG_RUNTIMES as readonly string[]).includes(name)
}

/** The runtime whose config folder an agent CLI or provider uses, or null for one that has none. */
export function agentConfigRuntimeOfCli(cli: string): AgentConfigRuntime | null {
  return Object.hasOwn(RUNTIME_OF_CLI, cli) ? RUNTIME_OF_CLI[cli] : null
}

/** The variable that moves a runtime's config folder, or null while it is not known. */
export function agentConfigVariable(runtime: AgentConfigRuntime): string | null {
  return FOLDERS[runtime].variable
}

/**
 * The folder in a home that a runtime uses when nothing moves it, as path
 * segments: `['.claude']`, or `['.config', 'opencode']`. For code that looks
 * for what BuildDog wrote under a folder that may be either a home or a
 * checkout, where the environment of the home is not known.
 */
export function agentConfigFolderInHome(runtime: AgentConfigRuntime): readonly string[] {
  return FOLDERS[runtime].inHome
}

/**
 * The runtime's own config folder, which it uses when it is started outside
 * BuildDog. It follows the person's environment as the runtime does, so
 * `CLAUDE_CONFIG_DIR` (its first entry, as the CLI reads a list) or
 * `CODEX_HOME` is the folder when it is set.
 */
export function globalAgentConfigDir(runtime: AgentConfigRuntime, context: AgentConfigContext): string {
  const rule = FOLDERS[runtime]
  const path = pathsFor(context.platform)
  if (rule.global) return rule.global(context, path)
  const value = rule.variable ? setting(context.env, rule.variable) : null
  // Claude takes a comma-separated list and uses its first entry.
  const moved = runtime === 'claude' ? value?.split(',')[0]?.trim() : value
  return moved || path.join(context.home, ...rule.inHome)
}

/** The runtime's folder in BuildDog's own setup: `~/.builddog/agents/<runtime>`. */
export function builddogAgentConfigDir(runtime: AgentConfigRuntime, context: AgentConfigContext): string {
  return pathsFor(context.platform).join(context.home, studioHomeDirName(context.home), 'agents', runtime)
}

/**
 * Whether this is one of the containers that BuildDog makes. Each is started
 * with its runtimes' variables pointing into the volume of sign-ins that every
 * container on its Docker host shares (`LOGINS_ENV`), so they are read off the
 * environment, in a container made before this check as much as in a new one.
 */
export function inBuilddogContainer(env: AgentConfigContext['env']): boolean {
  return env.CLAUDE_CONFIG_DIR === LOGINS_ENV.CLAUDE_CONFIG_DIR && env.CODEX_HOME === LOGINS_ENV.CODEX_HOME
}

/**
 * The config folder of an agent that BuildDog starts: BuildDog's own folder
 * for the runtime, which the launch points it at, or the global folder in
 * global mode.
 *
 * Two kinds of folder stay where they are, because the launch does not move
 * them. A runtime whose variable is not known (Gemini and Antigravity) keeps
 * its global folder. In a container that BuildDog made, every runtime keeps
 * the folder that the container points it at: those folders are in the
 * volume of sign-ins, which belongs to BuildDog and to nobody's own agents,
 * and moving them would sign every container out.
 */
export function agentConfigDir(runtime: AgentConfigRuntime, context: AgentConfigContext): string {
  if (usesGlobalSetup(context) || !FOLDERS[runtime].variable || inBuilddogContainer(context.env))
    return globalAgentConfigDir(runtime, context)
  return builddogAgentConfigDir(runtime, context)
}

/**
 * The variables that a launch of an agent on `runtime` sets, so that the
 * agent uses `agentConfigDir`. Empty where the launch moves nothing (see
 * `agentConfigDir`), and in global mode, where the agent finds its folder as
 * it does in the person's terminal. Each launch sets them after the person's own
 * environment, so BuildDog's value wins over one that the person exported in
 * their shell.
 */
export function agentConfigLaunchEnv(runtime: AgentConfigRuntime, context: AgentConfigContext): Record<string, string> {
  const variable = FOLDERS[runtime].variable
  if (usesGlobalSetup(context) || !variable || inBuilddogContainer(context.env)) return {}
  return { [variable]: agentConfigDir(runtime, context) }
}

/**
 * The folder that an agent that BuildDog starts reads its skills from. This
 * is `agentConfigDir`, except for a runtime that reads them only from its
 * folder in the home whatever its variable says (`homeForTheRest`, Cursor):
 * for that one it is the folder in the home. For reading only. BuildDog does
 * not write skills there.
 */
export function agentSkillsReadDir(runtime: AgentConfigRuntime, context: AgentConfigContext): string {
  const rule = FOLDERS[runtime]
  if (rule.homeForTheRest) return pathsFor(context.platform).join(context.home, ...rule.inHome)
  return agentConfigDir(runtime, context)
}

/**
 * The variables for a launch of the agent CLI or provider `cli` on this
 * machine (`agentConfigLaunchEnv`), with each folder that they name made if
 * it is not there yet: Codex refuses to start when `CODEX_HOME` names no
 * folder. Empty for a CLI with no runtime folder, such as a plain shell.
 */
export function prepareAgentConfigLaunchEnv(
  cli: string,
  context: AgentConfigContext = localAgentConfigContext(),
): Record<string, string> {
  const runtime = agentConfigRuntimeOfCli(cli)
  if (!runtime) return {}
  const env = agentConfigLaunchEnv(runtime, context)
  for (const folder of Object.values(env)) {
    // Synchronous because a terminal's launch is built in one synchronous
    // pass, and the folder has to be there before the CLI starts.
    mkdirSync(folder, { recursive: true })
  }
  return env
}

/**
 * The same variables as POSIX shell lines, for a launch whose home is on the
 * far side, such as a WSL distribution's. Each folder is written from `$HOME`,
 * so the far side's own home is the one used, and is made there before the
 * CLI starts. The app folder there is found by the rule that `studioHomeDir`
 * follows: `.builddog` when it exists, else `.sprintengine` when that exists,
 * else `.builddog`. None in global mode (`setup`, this machine's unless a
 * chat's own is given).
 */
export function agentConfigShellLines(cli: string, setup: AgentSetupMode = machineAgentSetup()): string[] {
  const runtime = agentConfigRuntimeOfCli(cli)
  const variable = runtime ? FOLDERS[runtime].variable : null
  if (setup === 'global' || !runtime || !variable) return []
  const folder = `"$HOME/${STUDIO_HOME_DIR}"`
  const legacy = `"$HOME/${LEGACY_STUDIO_HOME_DIR}"`
  return [
    `if [ ! -d ${folder} ] && [ -d ${legacy} ]; then export ${variable}=${legacy}/agents/${runtime}; else export ${variable}=${folder}/agents/${runtime}; fi`,
    `mkdir -p "$${variable}"`,
  ]
}

/**
 * The folder that holds a skill harness's `skills` folder under `root`, for
 * `harness`, whose folder in a project is `harnessDir` (`.claude`).
 *
 * In a project it is that folder. In the home it is the runtime's config
 * folder for the agents that BuildDog starts (`agentConfigDir`), so that a
 * skill installed for every project goes into BuildDog's own setup and never
 * into the person's global folder. Null where BuildDog's setup has no place
 * that the runtime reads: the shared `.agents` harness, which is not one
 * runtime's, a runtime whose variable is not known, and a runtime that reads
 * its skills only from its global folder (`homeForTheRest`). In global mode
 * every harness has its folder in the home, as in a project.
 */
export function skillHarnessFolder(
  root: string,
  harness: string,
  harnessDir: string,
  context: AgentConfigContext = localAgentConfigContext(),
): string | null {
  const path = pathsFor(context.platform)
  if (path.resolve(root) !== path.resolve(context.home) || usesGlobalSetup(context)) return path.join(root, harnessDir)
  if (!isAgentConfigRuntime(harness)) return null
  const rule = FOLDERS[harness]
  if (!rule.variable || rule.homeForTheRest) return null
  return agentConfigDir(harness, context)
}

/**
 * Claude's state file, which holds its sign-in, its MCP servers and its
 * record of each project, for the person's own Claude. Claude keeps it in the
 * home, beside its folder, unless `CLAUDE_CONFIG_DIR` is set, and then inside
 * that folder.
 */
export function globalClaudeStateFile(context: AgentConfigContext): string {
  const path = pathsFor(context.platform)
  const moved = setting(context.env, 'CLAUDE_CONFIG_DIR') !== null
  return moved
    ? path.join(globalAgentConfigDir('claude', context), '.claude.json')
    : path.join(context.home, '.claude.json')
}

/**
 * Claude's state file for the Claude that BuildDog starts. Inside its folder
 * once that folder is BuildDog's own, because the launch then sets the
 * variable.
 */
export function agentClaudeStateFile(context: AgentConfigContext): string {
  const folder = agentConfigDir('claude', context)
  if (folder === globalAgentConfigDir('claude', context)) return globalClaudeStateFile(context)
  return pathsFor(context.platform).join(folder, '.claude.json')
}

/**
 * The context of this machine and this process: its home folder, its
 * environment, its platform, and the setup that its agents use. That is this
 * machine's choice unless `setup` names a chat's own (`chatAgentSetup`).
 */
export function localAgentConfigContext(
  home: string = homedir(),
  env: AgentConfigContext['env'] = process.env,
  setup: AgentSetupMode = machineAgentSetup(),
): AgentConfigContext {
  return { home, env, platform: process.platform, setup }
}
