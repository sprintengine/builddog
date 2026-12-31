import type { Options, SDKUserMessage, SlashCommand } from '@anthropic-ai/claude-agent-sdk'
import { rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'

import type { ConversationCommand } from '../../shared/conversation/commands'
import type { ConversationCliRuntimeOverrides } from '../../shared/conversation-runtime'
import { isWslHostId } from '../../shared/execution-host'
import { hasClaudeManagedMcpConfig } from '../claude-managed-mcp'
import { claudeSettingsOption } from '../claude-pinned-settings'
import { stageProjectCommands } from '../claude-project-commands'
import { claudeProbeSpawn } from '../providers/claude-local-process'
import { copy } from '../../shared/copy'

/** The CLI id a Claude chat's command list is kept under. */
export const CLAUDE_COMMANDS_CLI = 'claude-code'

/**
 * Whether a name Claude Code lists is one a person types. A chat offers every
 * command the CLI lists and runs each as the CLI does (owner, 2026-12-09: no
 * list of commands a chat hides; one that does nothing in a chat is the
 * person's to find out). The one thing left out is the CLI's own plumbing,
 * which it names with a leading underscore (`__remote-workflow`): those are
 * sent by a server that launched the session, never typed.
 */
function typedByPeople(name: string): boolean {
  return !name.startsWith('_')
}

/** A SlashCommand row as the CLI sends it; newer CLIs add `builtin`. */
type SlashCommandRow = Partial<SlashCommand> & { builtin?: unknown }

/**
 * The composer's rows from Claude Code's `supportedCommands()` (or a
 * `commands_changed` push). Names stay exactly as the CLI reports them, a
 * plugin's `plugin:name` included, because that is what it runs when typed.
 *
 * Where a row comes from is not in the SDK's type. A CLI that marks its own
 * rows `builtin` (Claude Code 2.1.284 does) makes the rest tell-able: a
 * built-in is `cli`, and among the others a name the CLI also lists as a skill
 * is `skill` and anything else is `custom`. The skill names come from the
 * probe's `reloadSkills()` or a live session's init. A CLI that marks nothing
 * leaves built-ins and custom commands indistinguishable, and both read as
 * `custom`.
 */
export function mapClaudeCommands(
  rows: readonly unknown[],
  context: { skills?: readonly string[] | null } = {},
): ConversationCommand[] {
  const skills = new Set(context.skills ?? [])
  const byName = new Map<string, { command: ConversationCommand; builtin: boolean }>()
  for (const raw of rows) {
    if (!raw || typeof raw !== 'object') continue
    const row = raw as SlashCommandRow
    const name = typeof row.name === 'string' ? row.name.trim().replace(/^\//, '') : ''
    // The composer inserts `/name ` and the CLI reads up to the first space.
    if (!name || /\s/.test(name) || !typedByPeople(name)) continue
    const description = typeof row.description === 'string' ? row.description.trim() : ''
    const builtin = row.builtin === true
    // Rows can share a name, and the CLI runs the one it marks as its own.
    const existing = byName.get(name)
    if (existing && (existing.builtin || !builtin)) continue
    const aliases = Array.isArray(row.aliases)
      ? row.aliases.filter((alias): alias is string => typeof alias === 'string' && alias.trim().length > 0)
      : []
    const argumentHint = typeof row.argumentHint === 'string' ? row.argumentHint.trim() : ''
    const isSkill = skills.has(name) || aliases.some((alias) => skills.has(alias))
    const command: ConversationCommand = {
      name,
      ...(description ? { description } : {}),
      ...(argumentHint ? { argumentHint } : {}),
      ...(aliases.length ? { aliases } : {}),
      source: builtin ? 'cli' : isSkill ? 'skill' : 'custom',
    }
    byName.set(name, { command, builtin })
  }
  return [...byName.values()].map((entry) => entry.command)
}

/**
 * The list a live session's init names (`slash_commands`, names only), as
 * composer rows. Rows the list already holds keep their description, hint and
 * source, in their order; a name it does not know (an MCP server's prompt, a
 * skill added since the probe) is added after them with its name alone.
 */
export function claudeCommandsFromInit(
  init: { slash_commands?: unknown; skills?: unknown },
  known: readonly ConversationCommand[],
): ConversationCommand[] | null {
  if (!Array.isArray(init.slash_commands)) return null
  const skills = new Set(strings(init.skills) ?? [])
  const names = new Set(
    strings(init.slash_commands)
      ?.map((name) => name.trim().replace(/^\//, ''))
      .filter((name) => name && !/\s/.test(name) && typedByPeople(name)),
  )
  const kept = known.filter((command) => names.has(command.name))
  const keptNames = new Set(kept.map((command) => command.name))
  const added: ConversationCommand[] = [...names]
    .filter((name) => !keptNames.has(name))
    .map((name) => ({ name, source: skills.has(name) ? 'skill' : 'custom' }))
  return [...kept, ...added]
}

/** The skill names a live session's init reports, or null when it reports none. */
export function initSkillNames(init: { skills?: unknown }): string[] | null {
  return strings(init.skills)
}

/** Whether two lists offer the same names in the same order. */
export function sameCommandNames(a: readonly ConversationCommand[], b: readonly ConversationCommand[]): boolean {
  return a.length === b.length && a.every((command, index) => command.name === b[index]?.name)
}

function strings(value: unknown): string[] | null {
  return Array.isArray(value) ? value.filter((entry): entry is string => typeof entry === 'string') : null
}

// ── Probe: the list before a chat has said anything ────────────────────────

type CommandsQuery = {
  supportedCommands: () => Promise<SlashCommand[]>
  reloadSkills?: () => Promise<{ skills?: SlashCommand[] }>
  close: () => void
}

type QueryFunction = (input: { prompt: AsyncIterable<SDKUserMessage>; options: Options }) => CommandsQuery

export type ClaudeCommandsProbeDeps = {
  loadQuery?: () => Promise<QueryFunction>
  resolveExecutable?: (cliRuntimes?: ConversationCliRuntimeOverrides) => Promise<string>
  env?: () => Promise<Record<string, string>> | Record<string, string>
  timeoutMs?: number
  /** Whether an administrator's `managed-mcp.json` is installed; read from disk by default. */
  managedMcpConfig?: () => boolean
  /** Where the folder's project-commands plugin is staged while it lists; the system's temp folder by default. */
  tempDir?: string
}

const CLAUDE_COMMANDS_PROBE_TIMEOUT_MS = 20_000

/**
 * Claude Code's command list for a folder, asked the way a chat's session
 * would load it but with no turn sent: `query()` starts the CLI on an input
 * that never yields and asks `supportedCommands()`, which the CLI answers from
 * its initialize handshake (about 600 ms, nothing billed).
 *
 * The options that decide which commands exist match a chat's session: the
 * same executable and environment (the person's login, no inherited API key),
 * the chat's folder as cwd, `settingSources: ['user']` — a repository's
 * settings are never loaded, so its skills are not listed, just as a chat does
 * not load them — and the folder's `.claude/commands` staged as the plugin a
 * chat there is given (claude-project-commands.ts), so they are listed as the
 * `project:` commands a chat runs. The chat's attached-skills plugin is its own
 * per-chat state and is not part of a folder's list. What a probe does not
 * need is off: hooks (they would run the person's commands just to list) and
 * MCP servers (they would be started to be asked nothing). The prompts an MCP
 * server offers as commands therefore arrive only from a live session's init.
 */
export async function probeClaudeConversationCommands(
  input: { cwd: string; cliRuntimes?: ConversationCliRuntimeOverrides },
  deps: ClaudeCommandsProbeDeps = {},
): Promise<ConversationCommand[]> {
  if (isWslHostId(input.cliRuntimes?.[CLAUDE_COMMANDS_CLI]?.hostId)) {
    throw new Error(copy.main.conversationCommands.claude.claudeCodeCommandsCannotBe)
  }
  const timeoutMs = deps.timeoutMs ?? CLAUDE_COMMANDS_PROBE_TIMEOUT_MS
  const abort = new AbortController()
  let timer: ReturnType<typeof setTimeout> | undefined
  let session: CommandsQuery | undefined
  // Unreadable commands leave the list without them, as a chat starts without them.
  const staging = stageProjectCommands(deps.tempDir ?? tmpdir(), input.cwd).catch(() => null)
  try {
    const [query, executable, env, projectCommands] = await Promise.all([
      (deps.loadQuery ?? defaultLoadQuery)(),
      (deps.resolveExecutable ?? defaultResolveExecutable)(input.cliRuntimes),
      (deps.env ?? defaultEnv)(),
      staging,
    ])
    const { noTurns, probeEnv } = await import('../model-discovery/agent-sdk-probe')
    session = query({
      prompt: noTurns(abort.signal),
      options: {
        cwd: input.cwd,
        pathToClaudeCodeExecutable: executable,
        ...claudeProbeSpawn(),
        settingSources: ['user'],
        ...claudeSettingsOption({ disableAllHooks: true }),
        // Claude refuses strict MCP mode beside an administrator's
        // managed-mcp.json, which already keeps the person's own servers out.
        ...((deps.managedMcpConfig ?? hasClaudeManagedMcpConfig)() ? {} : { strictMcpConfig: true }),
        env: probeEnv(env),
        abortController: abort,
        ...(projectCommands ? { plugins: [{ type: 'local', path: projectCommands.dir }] } : {}),
      },
    })
    const deadline = new Promise<never>((_, reject) => {
      timer = setTimeout(
        () =>
          reject(new Error(copy.main.conversationCommands.claude.claudeCodeDidNotList(Math.round(timeoutMs / 1000)))),
        timeoutMs,
      )
    })
    const rows = await Promise.race([session.supportedCommands(), deadline])
    // Which of the rows are skills, for the menu's grouping. A CLI without
    // the request still lists every command, just with coarser sources.
    const skills = session.reloadSkills
      ? await Promise.race([session.reloadSkills(), deadline])
          .then((answer) => answer.skills?.map((skill) => skill.name) ?? null)
          .catch(() => null)
      : null
    return mapClaudeCommands(rows, { skills })
  } finally {
    if (timer) clearTimeout(timer)
    // close() ends the child; the abort is the backstop that kills it if close
    // was not reached or did not take, so a hung CLI never outlives the probe.
    try {
      session?.close()
    } catch {
      // Already closed.
    }
    abort.abort()
    const staged = await staging
    if (staged) await rm(staged.dir, { recursive: true, force: true }).catch(() => undefined)
  }
}

async function defaultLoadQuery(): Promise<QueryFunction> {
  const sdk = await import('@anthropic-ai/claude-agent-sdk')
  return sdk.query as unknown as QueryFunction
}

async function defaultResolveExecutable(cliRuntimes?: ConversationCliRuntimeOverrides): Promise<string> {
  const { resolveClaudeExecutable } = await import('../providers/claude-agent-provider')
  return resolveClaudeExecutable(cliRuntimes)
}

async function defaultEnv(): Promise<Record<string, string>> {
  const { claudeChatBaseEnv } = await import('../providers/claude-agent-provider')
  return claudeChatBaseEnv()
}
