import { parseMachinePath } from '../../shared/machine-paths'
import { existsSync, readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

import { agentClaudeStateFile, agentConfigDir, type AgentConfigContext } from '../platform/agent-config-dirs'
import { machineAgentSetup } from '../platform/agent-setup-mode'
import type { AgentSetupMode } from '../../../packages/studio-protocol/src/agent-sync'
import type {
  StudioEnvironmentReadiness,
  StudioReadinessCli,
  StudioReadinessWaiting,
} from '../../../packages/studio-protocol/src/readiness'
import { resolveConnectorLaunchFrom } from '../../shared/connector-launch'
import type { McpServerConfig } from '../../shared/electron-api'
import { scheduledAgentTitle, type ScheduledAgent, type ScheduledAgentView } from '../../shared/scheduled-agents'
import { copy } from '../../shared/copy'

const words = copy.server.environment.environmentReadiness

// What this machine has and lacks for the work it runs on its own
// (`environment.readiness`, packages/studio-protocol/src/readiness.ts), and the
// one rule both schedules and watches wait by: a fact this machine KNOWS is
// missing holds the work, in words; a fact it cannot tell holds nothing.
//
// Keys and sign-ins are never copied here from another machine (owner
// ruling): a person signs in on the machine, or copies a key to it when they
// choose. Until then the work names what it waits for.
//
// What is read, and how sure each read is:
//
//   - A CLI's command: the availability this process already probed; a CLI
//     not looked for yet is null.
//   - A CLI's sign-in: where the CLI keeps one in a file, a key in the
//     environment, or a key helper in its settings. A keychain (Claude Code
//     on macOS, Codex set to keep its login in one) cannot be read, so null.
//   - `gh`: its command and `gh auth token`, asked when a watch's read fails.
//   - MCP servers: the launch settings, by the same rule a launch refuses by.
//   - Skills: the ids the launch's installer answers to.
//   - Extensions: the modules loaded on this server.

export type EnvironmentReadinessDeps = {
  /** This machine's name, as the reasons name it. */
  machine: () => string
  /** The agent CLIs this build knows, and whether each one's command was found here (null: not looked for). */
  clis: () => Array<{ id: string; name: string; installed: boolean | null }>
  /** Where a CLI keeps its sign-in, read here; absent for the file checks below. */
  cliSignedIn?: (cliId: string) => boolean | null
  mcpServers: () => Record<string, McpServerConfig> | undefined
  /** Whether a skill id is one a launch here can install. */
  skillKnown: (skillId: string) => boolean
  /** The extensions loaded on this server; null where no module kernel runs. */
  extensions: () => readonly string[] | null
  /** `gh` here: whether its command is found and whether it holds a sign-in (null: cannot tell). */
  gh: () => Promise<{ installed: boolean | null; signedIn: boolean | null }>
  /** The schedules on this server, for what waits. */
  schedules?: () => ScheduledAgentView[]
  /** The pull requests watched here, with what each one's watch waits for. */
  watches?: () => Array<{ url: string; title: string; waiting?: string }>
}

export type EnvironmentReadiness = {
  read(): Promise<StudioEnvironmentReadiness>
  /**
   * Why this machine cannot run the schedule now; null when it can.
   * `signIn: false` leaves the sign-in read out (Run now: a misread sign-in
   * must not hold a schedule a person asked to run).
   */
  scheduleWaitingFor(agent: ScheduledAgent, options?: { signIn?: boolean }): string | null
  /** What a watch's failed read lacks here (`gh` not installed or not signed in); null when neither. */
  ghLacking(reason: string): Promise<string | null>
}

/** Whether a CLI holds a sign-in on this machine, from where it keeps one; null when that cannot be read. */
export function cliSignedInHere(
  cliId: string,
  env: NodeJS.ProcessEnv = process.env,
  platform: NodeJS.Platform = process.platform,
  home: string = homedir(),
  exists: (path: string) => boolean = existsSync,
  read: (path: string) => string | null = readText,
  setup: AgentSetupMode = machineAgentSetup(),
): boolean | null {
  const has = (...names: string[]) => names.some((name) => Boolean(env[name]?.trim()))
  // The folders that a scheduled run here would read: the machine's setup now.
  const context: AgentConfigContext = { home, env, platform, setup }
  if (cliId === 'claude-code') {
    if (
      has(
        'ANTHROPIC_API_KEY',
        'ANTHROPIC_AUTH_TOKEN',
        'CLAUDE_CODE_OAUTH_TOKEN',
        'CLAUDE_CODE_USE_BEDROCK',
        'CLAUDE_CODE_USE_VERTEX',
        'CLAUDE_CODE_USE_FOUNDRY',
      )
    )
      return true
    const dir = agentConfigDir('claude', context)
    // Its login can be kept apart from its folder, as a chat's container has it.
    if (exists(join(env.CLAUDE_SECURESTORAGE_CONFIG_DIR?.trim() || dir, '.credentials.json'))) return true
    // A key a console sign-in kept beside the CLI's state (`primaryApiKey`).
    const state = read(agentClaudeStateFile(context))
    if (state && /"primaryApiKey"\s*:\s*"[^"]/.test(state)) return true
    // A key helper, or a key set in its own settings, signs every run in.
    for (const file of ['settings.json', 'settings.local.json']) {
      const settings = read(join(dir, file))
      if (
        settings &&
        /"(apiKeyHelper|ANTHROPIC_API_KEY|ANTHROPIC_AUTH_TOKEN|CLAUDE_CODE_USE_BEDROCK|CLAUDE_CODE_USE_VERTEX|CLAUDE_CODE_USE_FOUNDRY)"/.test(
          settings,
        )
      )
        return true
    }
    // On macOS the sign-in is in the keychain, which is not read here.
    return platform === 'darwin' ? null : false
  }
  if (cliId === 'codex') {
    if (has('OPENAI_API_KEY', 'CODEX_API_KEY')) return true
    const dir = agentConfigDir('codex', context)
    if (exists(join(dir, 'auth.json'))) return true
    // Told to keep its login in the system's keyring: not read here.
    const config = read(join(dir, 'config.toml'))
    if (config && /^\s*cli_auth_credentials_store\s*=\s*["'](keyring|auto)["']/m.test(config)) return null
    return false
  }
  return null
}

function readText(path: string): string | null {
  try {
    return readFileSync(path, 'utf8')
  } catch {
    return null
  }
}

export function createEnvironmentReadiness(deps: EnvironmentReadinessDeps): EnvironmentReadiness {
  const signedIn = deps.cliSignedIn ?? ((cliId: string) => cliSignedInHere(cliId))
  const on = () => deps.machine() || words.thisMachine

  const scheduleWaitingFor = (agent: ScheduledAgent, options: { signIn?: boolean } = {}): string | null => {
    // A schedule in an SSH machine's folder is that machine's Studio's to run:
    // it never runs from here.
    const machine = parseMachinePath(agent.folderPath)
    if (machine) return words.itsFolderIsOn(machine.id)
    const extensions = deps.extensions()
    if (agent.ownerModuleId && extensions && !extensions.includes(agent.ownerModuleId))
      return words.extensionIsNotInstalledOn(agent.ownerModuleId, on())
    if (agent.ownerModuleId && !extensions) return words.extensionDoesNotRunOn(agent.ownerModuleId, on())
    // A run on another machine of this computer (a WSL distribution) has
    // that machine's CLIs and sign-ins, which are not read here.
    if (!agent.hostId || agent.hostId === 'local') {
      const cli = deps.clis().find((entry) => entry.id === agent.cli)
      const name = cli?.name ?? agent.cli
      if (cli?.installed === false) return words.isNotInstalledOn(name, on())
      if (options.signIn !== false && signedIn(agent.cli) === false) return words.isNotSignedInOn(name, on())
    }
    const servers = deps.mcpServers()
    for (const server of agent.mcpServers) {
      const resolved = resolveConnectorLaunchFrom({ connectorId: server.id, installedServers: servers })
      if (!resolved.ok)
        return servers?.[server.id]
          ? words.mcpServerIsSwitchedOffOn(server.name || server.id, on())
          : words.mcpServerIsNotSetUpOn(server.name || server.id, on())
    }
    for (const skill of agent.skills)
      if (!deps.skillKnown(skill.id)) return words.skillIsNotOn(skill.name || skill.id, on())
    return null
  }

  return {
    scheduleWaitingFor,
    async ghLacking(reason) {
      if (reason === 'gh-missing') return words.ghIsNotInstalledOn(on())
      if (reason !== 'gh-failed') return null
      const gh = await deps.gh().catch(() => ({ installed: null, signedIn: null }))
      if (gh.installed === false) return words.ghIsNotInstalledOn(on())
      return gh.signedIn === false ? words.ghIsNotSignedInOn(on()) : null
    },
    async read() {
      const clis: StudioReadinessCli[] = deps
        .clis()
        .map((cli) => ({ id: cli.id, name: cli.name, installed: cli.installed, signedIn: signedIn(cli.id) }))
      const servers = deps.mcpServers() ?? {}
      const waiting: StudioReadinessWaiting[] = []
      for (const agent of deps.schedules?.() ?? []) {
        const reason = agent.waiting ?? scheduleWaitingFor(agent)
        if (reason)
          waiting.push({
            kind: 'schedule',
            id: agent.id,
            title: scheduledAgentTitle(agent.prompt, agent.name),
            reason,
          })
      }
      for (const watch of deps.watches?.() ?? [])
        if (watch.waiting)
          waiting.push({ kind: 'pull-request-watch', id: watch.url, title: watch.title, reason: watch.waiting })
      return {
        machine: on(),
        clis,
        gh: await deps.gh().catch(() => ({ installed: null, signedIn: null })),
        mcpServers: Object.values(servers).map((server) => ({
          id: server.id,
          name: server.name || server.id,
          enabled: server.enabled === true,
        })),
        extensions: [...(deps.extensions() ?? [])],
        waiting,
      }
    },
  }
}
