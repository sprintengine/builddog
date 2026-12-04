import {
  studioNoParams,
  studioParams,
  studioParamsRefused,
  type StudioMethodTable,
  type StudioParamsRefusal,
  type StudioParsed,
  type StudioTopicTable,
} from './contract.js'
import type { McpClientTarget, McpSettings, McpTransport } from './agents.js'
import {
  STUDIO_AGENT_SETUP_CAPABILITY,
  STUDIO_KNOWLEDGE_BASE_CAPABILITY,
  STUDIO_NEW_CHAT_MEMORY_CAPABILITY,
} from './handshake.js'

// What a Studio's agents are set up with beyond their CLIs: the project's
// knowledge folder, the one an agent is told about at launch
// (`knowledge.resolveRoot`), the MCP servers written into each CLI's config
// (`mcp.sync`), configuration adopted from a CLI already on the machine
// (`agentConfig.*`), and the skills Studio ships (`builtinSkills.*`,
// `areaSkills.*`). Offered as `agent-setup` where the Studio holds these
// services (a desktop, in process).
//
// Grants. Resolving a project's knowledge folder and what a skill would
// install is `files:read`, about a folder a client that is not an owner may
// name only inside the ones Studio knows; a folder on an SSH machine is
// refused in words for now. What can run is `providers:read`. Switching
// Studio's own area skills is `settings:write`. What writes the programs and
// hooks the agent CLIs run on this machine (an MCP sync, an adopted
// configuration) is an owner's.
//
// `src/shared` re-exports each type under the name the app has always used.

/** Which agent harness a skill targets. */
export type SkillHarness = 'claude' | 'codex' | 'cursor' | 'gemini' | 'opencode' | 'grok' | 'agents'

// ── Knowledge ───────────────────────────────────────────────────────────────

/** A project's knowledge folder, resolved: where it is, or why it is not there. */
export type KnowledgeRootStatus =
  | { ok: true; rootPath: string; relativeRoot: string }
  | {
      ok: false
      status: 'missing-workspace' | 'invalid-relative-path' | 'missing-knowledge-root' | 'inaccessible'
      relativeRoot: string | null
      message: string
    }

/**
 * A project's knowledge base, as the launch settings keep it
 * (`projectKnowledgeRoots`), on the machine whose chats use it: a folder there;
 * a GitHub repository, kept as a local copy there (`path`) that is pulled
 * before each chat and then read as a folder; or an MCP server installed there,
 * which answers from its own index. Every chat in the project is told where it
 * is in one line; its README, or the server's tools, say how to use it.
 */
export type KnowledgeBaseSetting =
  | { kind: 'folder'; path: string }
  | { kind: 'repository'; repository: string; path: string }
  | { kind: 'mcp'; serverId: string; name: string }

/**
 * A value of `projectKnowledgeRoots`. A string is how a knowledge folder was
 * kept before the kinds: a path relative to the project. It is still read
 * (as a folder) and still written by a window from before the kinds.
 */
export type ProjectKnowledgeValue = string | KnowledgeBaseSetting

/** What a person picks; the Studio fills in the rest (a repository's local copy, a server's name). */
export type KnowledgeBaseChoice =
  { kind: 'folder'; path: string } | { kind: 'repository'; repository: string } | { kind: 'mcp'; serverId: string }

/** A project's knowledge base, as `knowledgeBase.get` and `.set` answer it. */
export type KnowledgeBaseView = {
  /** The project the setting belongs to, on that machine: the key it is kept under. */
  projectRoot: string
  /** Its knowledge base; a relative folder from before the kinds reads as the folder it names. */
  knowledgeBase: KnowledgeBaseSetting | null
  /** That machine's home folder, so a client can shorten a path to `~/…` as it shows it. */
  home?: string
}

/** What `knowledgeBase.get` offers to pick from, on that machine. */
export type KnowledgeBaseChoices = {
  /** Folders already used as a knowledge base there, by any project. */
  folders: string[]
  /** The MCP servers installed there: their ids and names, nothing they run with. */
  mcpServers: Array<{ id: string; name: string }>
}

/**
 * What a project's New chat remembers there, as `newChatMemory.get` and `.set`
 * answer it: where its Worktree switch was last left.
 */
export type NewChatMemory = {
  /** The project the memory belongs to, on that machine: the key it is kept under. */
  projectRoot: string
  /** True when its next new chat opens in a worktree of its own; false for "No worktree". */
  worktree: boolean
}

/** One GitHub repository the machine's account reaches. */
export type KnowledgeBaseRepository = {
  /** `owner/name`. */
  repository: string
  /** When it was last pushed to, ms epoch, when GitHub said. */
  updatedAt?: number
}

/**
 * `owner/name` out of what a person typed: `owner/name` itself, or a link to
 * the repository on GitHub (`https://github.com/owner/name`, with or without
 * `.git` or a path after it, or `git@github.com:owner/name.git`). Null for
 * anything else.
 */
export function parseGitHubRepository(text: string): string | null {
  const value = text.trim()
  const named = /^([A-Za-z0-9](?:[A-Za-z0-9-]{0,38}))\/([A-Za-z0-9._-]{1,100})$/u
  const fromLink =
    /^(?:https?:\/\/)?(?:www\.)?github\.com\/([^/\s]+)\/([^/\s#?]+)(?:[/#?].*)?$/iu.exec(value) ??
    /^git@github\.com:([^/\s]+)\/([^/\s]+)$/iu.exec(value)
  const candidate = fromLink ? `${fromLink[1]}/${fromLink[2]!.replace(/\.git$/iu, '')}` : value
  const parts = named.exec(candidate)
  if (!parts || parts[2] === '.' || parts[2] === '..') return null
  return `${parts[1]}/${parts[2]}`
}

/** Where a knowledge base is, as a person reads it: the folder (from `~` under `home`), the repository's `owner/name`, or the server's name. */
export function knowledgeBaseLocation(knowledge: KnowledgeBaseSetting, home?: string | null): string {
  if (knowledge.kind === 'repository') return knowledge.repository
  if (knowledge.kind === 'mcp') return knowledge.name
  return shortenHome(knowledge.path, home)
}

/** A path under `home` written from `~`, by the path as written (either separator, any case). */
export function shortenHome(path: string, home?: string | null): string {
  const key = (value: string) => value.replace(/\\/gu, '/').replace(/\/+$/u, '').toLowerCase()
  const root = (home ?? '').replace(/[\\/]+$/u, '')
  if (!root) return path
  const inside = key(path) === key(root) || key(path).startsWith(`${key(root)}/`)
  if (!inside) return path
  const rest = path.slice(root.length).replace(/^[\\/]+/u, '')
  return rest ? `~/${rest.replace(/\\/gu, '/')}` : '~'
}

// ── MCP ───────────────────────────────────────────────────────────────────

export type McpValidationIssue = {
  level: 'error' | 'warning'
  serverId?: string
  client?: McpClientTarget
  message: string
}

export type McpSyncTarget = {
  client: McpClientTarget
  path: string
  serverIds: string[]
}

export type McpSyncPreview =
  | { ok: true; targets: McpSyncTarget[]; issues: McpValidationIssue[] }
  | { ok: false; message: string; issues?: McpValidationIssue[] }

export type McpSyncResult =
  | { ok: true; targets: McpSyncTarget[]; issues: McpValidationIssue[] }
  | { ok: false; message: string; issues?: McpValidationIssue[] }

export type McpSyncInput = {
  workspaceRoot: string
  settings: McpSettings
  clients?: McpClientTarget[]
  /**
   * Servers this sync must take OUT of every CLI's config, named because the
   * settings no longer do. A server is pruned from a config only while
   * `settings` still names it, so a caller that has just forgotten one — an
   * uninstalled plugin's, say — has to say so here or the entry survives in
   * `.mcp.json` for good.
   */
  forgetServerIds?: string[]
  requiredOnly?: boolean
  write?: boolean
  // Connector-scoped writes are exclusive: the worktree config must end with
  // exactly the servers in this sync (the connector set). Any MCP server the
  // base repo committed into the worktree config is pruned rather than merged,
  // preserving the connector-only isolation contract. Off (default) keeps the
  // normal workspace behavior of merging over the user's configured servers.
  pruneUnlistedServers?: boolean
}

// ── Adopting another CLI's configuration ───────────────────────────────────

/**
 * The two CLIs the first-run import wizard scans for existing config. A closed
 * pair, not a list of every CLI: the paths it scans are the *user-level* ones
 * (`~/.codex/config.toml`, `~/.claude.json`), which no plugin manifest declares
 * — manifests declare the workspace paths the writer owns.
 *
 * The parsers behind it are already shared with the manifest-driven read path
 * (src/main/mcp-config-readers), so there is one parser per format. What is
 * still literal here is the path list; widening the wizard to every CLI means
 * declaring those user-level paths in the manifests and resolving them through
 * `resolveMcpConfigPath`, which is the read path's job, not another
 * hardcoded pair here.
 */
export type AgentConfigImportSource = 'codex' | 'claude-code'

export type AgentConfigDetectedMcpServer = {
  key: string
  id: string
  name: string
  source: AgentConfigImportSource
  sourceLabel: string
  transport: McpTransport
  enabled: boolean
  envVarNames: string[]
  hasSecretValues: boolean
}

export type AgentConfigDetectedSkill = {
  key: string
  id: string
  name: string
  source: AgentConfigImportSource
  sourceLabel: string
  adoptable: boolean
}

export type AgentConfigDetectInput = {
  sources?: AgentConfigImportSource[]
}

export type AgentConfigDetectResult =
  | {
      ok: true
      mcpServers: AgentConfigDetectedMcpServer[]
      skills: AgentConfigDetectedSkill[]
      warnings: string[]
    }
  | { ok: false; message: string; warnings?: string[] }

export type AgentConfigAdoptInput = {
  workspaceRoot: string
  mcpServerKeys?: string[]
  skillKeys?: string[]
}

export type AgentConfigAdoptedMcpServer = {
  id: string
  clients: McpClientTarget[]
}

export type AgentConfigAdoptedSkill = {
  id: string
  status: 'installed' | 'updated'
}

export type AgentConfigAdoptResult =
  | {
      ok: true
      adoptedMcpServers: AgentConfigAdoptedMcpServer[]
      adoptedSkills: AgentConfigAdoptedSkill[]
      warnings: string[]
    }
  | {
      ok: false
      message: string
      adoptedMcpServers?: AgentConfigAdoptedMcpServer[]
      adoptedSkills?: AgentConfigAdoptedSkill[]
      warnings?: string[]
    }

// ── Studio's own skills ────────────────────────────────────────────────────

export type BuiltinSkill = {
  id: string
  name: string
  version: string
  description: string
  harnesses?: SkillHarness[]
  targetPolicy?: 'agents' | 'all-native'
}

export type BuiltinSkillTargetState = {
  harness: string
  destinationPath?: string
  status: 'missing' | 'installed' | 'update-available' | 'modified' | 'local' | 'prompt-shim' | 'unsupported'
  installedVersion?: string
  pluginId?: string
  displayName?: string
  support?: 'native' | 'prompt-shim' | 'unsupported'
  installScope?: 'workspace' | 'user'
  format?: string
  restartRequired?: boolean
}

export type BuiltinSkillStatus =
  | { ok: true; status: 'missing'; skill: BuiltinSkill; destinationPath: string; targets: BuiltinSkillTargetState[] }
  | {
      ok: true
      status: 'installed'
      skill: BuiltinSkill
      destinationPath: string
      installedVersion: string
      targets: BuiltinSkillTargetState[]
    }
  | {
      ok: true
      status: 'update-available'
      skill: BuiltinSkill
      destinationPath: string
      installedVersion: string
      targets: BuiltinSkillTargetState[]
    }
  | {
      ok: true
      status: 'modified'
      skill: BuiltinSkill
      destinationPath: string
      installedVersion: string
      targets: BuiltinSkillTargetState[]
    }
  | {
      ok: true
      status: 'local'
      skill: BuiltinSkill
      destinationPath: string
      message: string
      targets: BuiltinSkillTargetState[]
    }
  | { ok: false; status: 'unknown-skill' | 'missing-workspace' | 'missing-source'; skillId: string; message: string }

export type StudioAreaSkillId =
  | 'studio-backlog'
  | 'studio-design-system'
  | 'studio-canvas'
  | 'studio-scheduled-agents'
  | 'studio-diff-tours'
  | 'studio-workspaces'
  | 'studio-extensions'
  | 'studio-ship'

/** What the person has decided, per skill. Absent from both lists: never asked. */
export type StudioAreaSkillChoices = {
  enabled: StudioAreaSkillId[]
  /** Suggestions the person turned down; a dismissed skill is still a switch in Settings. */
  dismissed: StudioAreaSkillId[]
}

// ── Methods ─────────────────────────────────────────────────────────────────

type Commanded<T> = { commandId: string } & T

/**
 * A project's knowledge folder: the workspace's folder and the folder's path
 * inside it. A folder, held to the ones Studio knows for a client that is not
 * an owner, as a file's is; not a workspace's address.
 */
export type KnowledgeRootParams = { workspaceFolder: string | null; relativeRoot: string | null }

/** Refused `not_found`: a workspace a client that is not an owner may not name. */
export type StudioAgentSetupMethodMap = {
  'knowledge.resolveRoot': { params: KnowledgeRootParams; result: KnowledgeRootStatus; errors: 'not_found' }
  /** Write (or, without `write`, preview) each CLI's MCP config in a workspace. */
  'mcp.sync': { params: Commanded<McpSyncInput>; result: McpSyncResult; errors: 'not_found' }
  /** What another CLI already on this machine is set up with: names only, never a secret's value. */
  'agentConfig.detect': { params: AgentConfigDetectInput; result: AgentConfigDetectResult }
  'agentConfig.adopt': { params: Commanded<AgentConfigAdoptInput>; result: AgentConfigAdoptResult; errors: 'not_found' }
  'builtinSkills.list': { params: Record<string, never>; result: { skills: BuiltinSkill[] } }
  'builtinSkills.status': {
    params: { workspaceFolder: string | null; skillId: string }
    result: BuiltinSkillStatus
    errors: 'not_found'
  }
  'areaSkills.get': { params: Record<string, never>; result: StudioAreaSkillChoices }
  'areaSkills.setEnabled': {
    params: Commanded<{ skillId: StudioAreaSkillId; enabled: boolean }>
    result: StudioAreaSkillChoices
  }
  /** A surface's suggestion turned down; the skill stays a switch in Settings. */
  'areaSkills.dismiss': { params: Commanded<{ skillId: StudioAreaSkillId }>; result: StudioAreaSkillChoices }
  /**
   * The knowledge base of the project a folder there belongs to (a chat's
   * folder, a worktree's, or a project's own), with what it may be set to.
   * Refused `not_found` for a folder a client that is not an owner may not name.
   */
  'knowledgeBase.get': {
    params: { folder: string }
    result: KnowledgeBaseView & { choices: KnowledgeBaseChoices }
    errors: 'not_found'
  }
  /**
   * Set that project's knowledge base, or remove it with null. A repository is
   * copied to the machine in the background; the next chat pulls it. Refused
   * `not_found` for a folder (the project's, or a folder picked) a client that
   * is not an owner may not name, or an MCP server that is not installed there.
   * A repository or an MCP server is the machine's credentials at work (a
   * clone with its GitHub account, a server with its keys started in every
   * chat), so a client that is not an owner sets one only holding
   * `settings:write`, and is refused `scope_required` otherwise.
   */
  'knowledgeBase.set': {
    params: Commanded<{ folder: string; choice: KnowledgeBaseChoice | null }>
    result: KnowledgeBaseView
    errors: 'not_found'
  }
  /**
   * The GitHub repositories the machine's GitHub account reaches, most recently
   * pushed first, filtered by `query` when given. `note` says in words why
   * there are none to list (no GitHub CLI there, not signed in). An owner's:
   * any other client types `owner/name` instead.
   */
  'knowledgeBase.repositories': {
    params: { query?: string }
    result: { repositories: KnowledgeBaseRepository[]; note?: string }
  }
  /**
   * What the New chat of the project a folder there belongs to remembers:
   * where its Worktree switch was last left, on when it never was. Refused
   * `not_found` for a folder a client that is not an owner may not name.
   */
  'newChatMemory.get': { params: { folder: string }; result: NewChatMemory; errors: 'not_found' }
  /**
   * Remember where that project's New chat leaves the Worktree switch, as the
   * person turns it in a new chat there. Refused `not_found` as `.get` is.
   */
  'newChatMemory.set': {
    params: Commanded<{ folder: string; worktree: boolean }>
    result: NewChatMemory
    errors: 'not_found'
  }
}

export type StudioAgentSetupMethod = keyof StudioAgentSetupMethodMap

export type StudioAgentSetupTopicMap = {
  /** The person's area-skill choices, after each change. */
  'areaSkills.changed': { params: Record<string, never>; payload: StudioAreaSkillChoices; stream: 'push' }
}

// ── Validation ──────────────────────────────────────────────────────────────

type Refusal = StudioParamsRefusal
const refuse = (message: string): Refusal => studioParamsRefused(message)

const COMMAND_ID = '"commandId" names this command: a string of 1 to 200 characters.'
const STUDIO_AREA_SKILL_IDS: readonly StudioAreaSkillId[] = [
  'studio-backlog',
  'studio-design-system',
  'studio-canvas',
  'studio-scheduled-agents',
  'studio-diff-tours',
  'studio-workspaces',
  'studio-extensions',
  'studio-ship',
]

function record(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}
function id(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= 200
}
function folder(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= 4096 && !value.includes('\0')
}
function relative(value: unknown): value is string {
  return typeof value === 'string' && value.length <= 4096 && !value.includes('\0')
}
function ids(value: unknown, max = 500): value is string[] {
  return Array.isArray(value) && value.length <= max && value.every(id)
}

function commanded<P>(
  read: (value: Record<string, unknown>) => StudioParsed<P>,
): (value: Record<string, unknown>) => StudioParsed<Commanded<P>> {
  return (value) => {
    if (!id(value.commandId)) return refuse(COMMAND_ID)
    const parsed = read(value)
    return parsed.ok ? studioParams({ commandId: value.commandId, ...parsed.params }) : parsed
  }
}

function knowledgeRoot(value: Record<string, unknown>): StudioParsed<KnowledgeRootParams> {
  if (value.workspaceFolder !== null && !folder(value.workspaceFolder))
    return refuse('"workspaceFolder" is the workspace\'s folder, or null.')
  if (value.relativeRoot !== null && value.relativeRoot !== undefined && !relative(value.relativeRoot))
    return refuse('"relativeRoot" is a path inside the workspace, or null.')
  return studioParams({
    workspaceFolder: value.workspaceFolder as string | null,
    relativeRoot: (value.relativeRoot ?? null) as string | null,
  })
}

/** The workspace an owner's write names, in the shape its service takes. */
function ownersWorkspace(value: Record<string, unknown>): StudioParsed<{ workspaceRoot: string }> {
  return folder(value.workspaceRoot)
    ? studioParams({ workspaceRoot: value.workspaceRoot })
    : refuse('"workspaceRoot" is the workspace\'s folder.')
}

function areaSkill(value: unknown): value is StudioAreaSkillId {
  return (STUDIO_AREA_SKILL_IDS as readonly unknown[]).includes(value)
}

/** The settings a sync writes, read by the Studio's own normalizer: here, only their shape. */
function mcpSync(value: Record<string, unknown>): StudioParsed<McpSyncInput> {
  const at = ownersWorkspace(value)
  if (!at.ok) return at
  if (!record(value.settings) || !record(value.settings.servers))
    return refuse('"settings" is { syncEnabled, servers }.')
  if (value.clients !== undefined && !ids(value.clients, 50)) return refuse('"clients" is a list of CLI ids.')
  if (value.forgetServerIds !== undefined && !ids(value.forgetServerIds))
    return refuse('"forgetServerIds" is a list of ids.')
  return studioParams({
    workspaceRoot: at.params.workspaceRoot,
    settings: value.settings as McpSettings,
    ...(value.clients === undefined ? {} : { clients: [...(value.clients as string[])] }),
    ...(value.forgetServerIds === undefined ? {} : { forgetServerIds: [...(value.forgetServerIds as string[])] }),
    ...(value.requiredOnly === true ? { requiredOnly: true } : {}),
    ...(value.write === true ? { write: true } : {}),
    ...(value.pruneUnlistedServers === true ? { pruneUnlistedServers: true } : {}),
  })
}

function knowledgeChoice(value: unknown): KnowledgeBaseChoice | null | undefined {
  if (value === null) return null
  if (!record(value)) return undefined
  if (value.kind === 'folder' && folder(value.path)) return { kind: 'folder', path: value.path }
  if (value.kind === 'repository' && typeof value.repository === 'string') {
    const repository = parseGitHubRepository(value.repository)
    return repository ? { kind: 'repository', repository } : undefined
  }
  if (value.kind === 'mcp' && id(value.serverId)) return { kind: 'mcp', serverId: value.serverId }
  return undefined
}

// ── The table ───────────────────────────────────────────────────────────────

const WRITES_AGENT_PROGRAMS =
  'It writes what the agent CLIs on this machine run: their MCP servers or the configuration adopted into them.'

const held = (scope: 'files:read' | 'providers:read' | 'settings:write', mutation = false) =>
  ({ scope, mutation, capability: STUDIO_AGENT_SETUP_CAPABILITY }) as const
const LISTS_GITHUB_ACCOUNT = "It lists the repositories this machine's GitHub account reaches, private ones included."

// A project's knowledge base is kept beside its workspaces, as its scheduled
// agents are: read with the workspaces, set by a client that may operate them.
const knowledge = (scope: 'workspaces:read' | 'workspaces:operate', mutation = false) =>
  ({ scope, mutation, capability: STUDIO_KNOWLEDGE_BASE_CAPABILITY }) as const
// A project's New chat memory is kept beside its workspaces too, and is
// written by whoever may start a chat there.
const newChatMemory = (scope: 'workspaces:read' | 'workspaces:operate', mutation = false) =>
  ({ scope, mutation, capability: STUDIO_NEW_CHAT_MEMORY_CAPABILITY }) as const
const owners = (scope: 'files:read' | 'settings:write') =>
  ({ ...held(scope, true), owner: WRITES_AGENT_PROGRAMS }) as const

export const STUDIO_AGENT_SETUP_METHODS: StudioMethodTable<StudioAgentSetupMethodMap> = {
  'knowledge.resolveRoot': { ...held('files:read'), params: knowledgeRoot },
  'mcp.sync': { ...owners('settings:write'), params: commanded(mcpSync) },
  'agentConfig.detect': {
    ...held('providers:read'),
    params: (value) => {
      if (value.sources === undefined) return studioParams({})
      const sources = Array.isArray(value.sources)
        ? value.sources.filter(
            (source): source is AgentConfigImportSource => source === 'codex' || source === 'claude-code',
          )
        : null
      return sources ? studioParams({ sources }) : refuse('"sources" is a list of "codex" and "claude-code".')
    },
  },
  'agentConfig.adopt': {
    ...owners('settings:write'),
    params: commanded((value) => {
      const at = ownersWorkspace(value)
      if (!at.ok) return at
      if (value.mcpServerKeys !== undefined && !ids(value.mcpServerKeys))
        return refuse('"mcpServerKeys" is a list of keys.')
      if (value.skillKeys !== undefined && !ids(value.skillKeys)) return refuse('"skillKeys" is a list of keys.')
      return studioParams({
        workspaceRoot: at.params.workspaceRoot,
        ...(value.mcpServerKeys === undefined ? {} : { mcpServerKeys: [...(value.mcpServerKeys as string[])] }),
        ...(value.skillKeys === undefined ? {} : { skillKeys: [...(value.skillKeys as string[])] }),
      })
    }),
  },
  'builtinSkills.list': { ...held('providers:read'), params: studioNoParams },
  'builtinSkills.status': {
    ...held('files:read'),
    params: (value) => {
      if (value.workspaceFolder !== null && !folder(value.workspaceFolder))
        return refuse('"workspaceFolder" is the workspace\'s folder, or null.')
      if (!id(value.skillId)) return refuse('"skillId" names a built-in skill.')
      return studioParams({ workspaceFolder: value.workspaceFolder as string | null, skillId: value.skillId })
    },
  },
  'areaSkills.get': { ...held('providers:read'), params: studioNoParams },
  'areaSkills.setEnabled': {
    ...held('settings:write', true),
    params: commanded((value) => {
      if (!areaSkill(value.skillId)) return refuse('"skillId" names one of BuildDog\'s area skills.')
      if (typeof value.enabled !== 'boolean') return refuse('"enabled" is true or false.')
      return studioParams({ skillId: value.skillId, enabled: value.enabled })
    }),
  },
  'areaSkills.dismiss': {
    ...held('settings:write', true),
    params: commanded((value) =>
      areaSkill(value.skillId)
        ? studioParams({ skillId: value.skillId })
        : refuse('"skillId" names one of BuildDog\'s area skills.'),
    ),
  },
  'knowledgeBase.get': {
    ...knowledge('workspaces:read'),
    params: (value) =>
      folder(value.folder) ? studioParams({ folder: value.folder }) : refuse('"folder" is a folder of the project.'),
  },
  'knowledgeBase.set': {
    ...knowledge('workspaces:operate', true),
    params: commanded((value) => {
      if (!folder(value.folder)) return refuse('"folder" is a folder of the project.')
      const choice = knowledgeChoice(value.choice)
      if (choice === undefined)
        return refuse(
          '"choice" is { kind: "folder", path }, { kind: "repository", repository: "owner/name" }, { kind: "mcp", serverId }, or null.',
        )
      return studioParams({ folder: value.folder, choice })
    }),
  },
  'knowledgeBase.repositories': {
    ...knowledge('workspaces:read'),
    owner: LISTS_GITHUB_ACCOUNT,
    params: (value) => {
      if (value.query === undefined) return studioParams({})
      return typeof value.query === 'string' && value.query.length <= 200
        ? studioParams({ query: value.query })
        : refuse('"query" is up to 200 characters.')
    },
  },
  'newChatMemory.get': {
    ...newChatMemory('workspaces:read'),
    params: (value) =>
      folder(value.folder) ? studioParams({ folder: value.folder }) : refuse('"folder" is a folder of the project.'),
  },
  'newChatMemory.set': {
    ...newChatMemory('workspaces:operate', true),
    params: commanded((value) => {
      if (!folder(value.folder)) return refuse('"folder" is a folder of the project.')
      if (typeof value.worktree !== 'boolean') return refuse('"worktree" is true or false.')
      return studioParams({ folder: value.folder, worktree: value.worktree })
    }),
  },
}

const push = (scope: 'files:read' | 'providers:read') =>
  ({ scope, capability: STUDIO_AGENT_SETUP_CAPABILITY, push: true, params: studioNoParams }) as const

export const STUDIO_AGENT_SETUP_TOPICS: StudioTopicTable<StudioAgentSetupTopicMap> = {
  'areaSkills.changed': push('providers:read'),
}
