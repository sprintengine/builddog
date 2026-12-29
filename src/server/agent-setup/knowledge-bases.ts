import { randomUUID } from 'node:crypto'
import { mkdir, rename, rm, stat } from 'node:fs/promises'
import { homedir } from 'node:os'
import { dirname, isAbsolute, join } from 'node:path'

import type {
  KnowledgeBaseChoice,
  KnowledgeBaseChoices,
  KnowledgeBaseRepository,
  KnowledgeBaseSetting,
  KnowledgeBaseView,
} from '../../../packages/studio-protocol/src/public'
import type { ConversationMcpServer } from '../../shared/conversation-runtime'
import { copy } from '../../shared/copy'
import {
  findProjectKnowledge,
  knowledgeBaseInstruction,
  knowledgeBaseOf,
  normalizeProjectKnowledgeValue,
  normalizeProjectRootKey,
} from '../../shared/knowledge-base'
import type { AgentLaunchSettings, AgentLaunchSettingsPatch } from '../../shared/launch-settings'
import type { McpServerConfig } from '../../shared/ipc/mcp'
import { errorMessage } from '../../shared/errors'

// Each project's knowledge base, on the machine whose chats use it (owner
// ruling 2026-12-03): the setting the launch settings keep in
// `projectKnowledgeRoots`, read and set over the Studio protocol
// (`knowledgeBase.*`) by every client alike, and resolved here for each chat
// as it starts, so a chat on any runtime, started from any client, is told
// where it is.
//
// A repository is a local copy in this Studio's data folder, made with this
// machine's own GitHub credentials (`gh`, else git's own), and pulled before
// each chat. A copy that cannot be made or pulled never fails the chat: the
// chat starts with what there is, and says so in its own tray.

/** What a chat starting now is given: the line its agent is told, where it may read, and the server it runs with. */
export type ChatKnowledgeBase = {
  /**
   * What the chat's agent is told of its own part, ahead of the knowledge
   * base's line: a project's agent and its threads (projects/project-agent.ts).
   * No knowledge base has it.
   */
  standing?: string
  /** BuildDog compacts this chat by its own rules, so the CLI leaves that alone while the chat is idle. */
  compacted?: true
  /** The one line, for the agent's standing instructions; absent when there is nothing to point it at. */
  instruction?: string
  /** A folder the agent may read outside its own: the knowledge folder, or a repository's local copy. */
  folder?: string
  /** The knowledge base's MCP server, started with the chat. */
  mcpServer?: ConversationMcpServer
  /** Something the person is told in the chat: a folder that is not here, a pull that failed. */
  notice?: string
}

export type StudioKnowledgeBases = {
  get(folder: string): Promise<KnowledgeBaseView & { choices: KnowledgeBaseChoices }>
  set(
    folder: string,
    choice: KnowledgeBaseChoice | null,
  ): Promise<{ ok: true; view: KnowledgeBaseView } | { ok: false; message: string }>
  repositories(query?: string): Promise<{ repositories: KnowledgeBaseRepository[]; note?: string }>
  /** The knowledge base of the project a chat runs in, made ready for it (a repository pulled). */
  forChat(chat: { workspaceId: string; workspaceRoot: string }): Promise<ChatKnowledgeBase | null>
  /** Which knowledge base that is, as one string to compare: null for none. Reads the setting alone, so it is cheap to ask at each message. */
  keyForChat(chat: { workspaceId: string; workspaceRoot: string }): string | null
}

export type GitOutcome = { ok: true } | { ok: false; message: string; missing?: boolean }

export type StudioKnowledgeBasesDeps = {
  settings: {
    get(): AgentLaunchSettings
    update(patch: AgentLaunchSettingsPatch, actor: 'ui' | 'system'): unknown
  }
  /** This Studio's data folder: repositories are copied under it. */
  dataDir: () => string
  /** The project a folder there belongs to, as the workspace records say (a worktree's is its repository's). */
  projectRootOf: (folder: string) => string | null
  /** The project a chat belongs to, by its workspace record. */
  projectRootOfChat: (workspaceId: string) => string | null
  /** An installed MCP server, as a chat starts it. */
  mcpServer: (config: McpServerConfig) => Promise<ConversationMcpServer>
  /** `gh repo clone`; `missing` when there is no `gh` here. */
  ghClone: (repository: string, into: string) => Promise<GitOutcome>
  /** `git clone https://github.com/<repository>.git`, for a machine with no `gh`. */
  gitClone: (repository: string, into: string) => Promise<GitOutcome>
  /** `git pull --ff-only` in the copy. */
  gitPull: (folder: string) => Promise<GitOutcome>
  /** `gh repo list`: owner/name and when each was pushed to. */
  ghRepositories: () => Promise<
    { ok: true; repositories: KnowledgeBaseRepository[] } | { ok: false; reason: 'missing' | 'signed-out' | 'failed' }
  >
  isFolder?: (path: string) => Promise<boolean>
  /** The file operations a copy is made with; the real file system unless a test says otherwise. */
  files?: {
    mkdir(path: string): Promise<unknown>
    remove(path: string): Promise<unknown>
    rename(from: string, to: string): Promise<unknown>
  }
  home?: () => string
  now?: () => number
}

/** How long the list of repositories is kept before `gh` is asked again. */
const REPOSITORIES_FRESH_MS = 5 * 60_000

const defaultIsFolder = async (path: string): Promise<boolean> => {
  try {
    return (await stat(path)).isDirectory()
  } catch {
    return false
  }
}

/** Where a repository's local copy is kept, under the data folder. */
export function repositoryCopyPath(dataDir: string, repository: string): string {
  const [owner, name] = repository.split('/')
  return join(dataDir, 'knowledge-bases', 'github', owner!, name!)
}

export function createStudioKnowledgeBases(deps: StudioKnowledgeBasesDeps): StudioKnowledgeBases {
  const isFolder = deps.isFolder ?? defaultIsFolder
  const files = deps.files ?? {
    mkdir: (path: string) => mkdir(path, { recursive: true }),
    remove: (path: string) => rm(path, { recursive: true, force: true }),
    rename: (from: string, to: string) => rename(from, to),
  }
  const now = deps.now ?? (() => Date.now())
  const home = deps.home ?? (() => homedir())
  // One copy or pull per repository at a time; chats starting together share it.
  const syncing = new Map<string, Promise<{ ready: boolean; notice?: string }>>()
  let listed: { at: number; repositories: KnowledgeBaseRepository[] } | null = null

  /** The project a folder belongs to: its workspace's, else the one whose knowledge base it falls under, else itself. */
  function projectOf(folder: string): { projectRoot: string; found: ReturnType<typeof findProjectKnowledge> } {
    const roots = deps.settings.get().projectKnowledgeRoots
    const recorded = normalizeProjectRootKey(deps.projectRootOf(folder))
    const found = findProjectKnowledge(recorded ?? folder, roots)
    return { projectRoot: recorded ?? found?.projectRoot ?? normalizeProjectRootKey(folder) ?? folder, found }
  }

  function viewOf(projectRoot: string, found: ReturnType<typeof findProjectKnowledge>): KnowledgeBaseView {
    return {
      projectRoot,
      knowledgeBase: found ? knowledgeBaseOf(found.projectRoot, found.value) : null,
      home: home(),
    }
  }

  async function syncRepository(repository: string, path: string): Promise<{ ready: boolean; notice?: string }> {
    if (await isFolder(join(path, '.git'))) {
      const pulled = await deps.gitPull(path)
      if (pulled.ok) return { ready: true }
      return { ready: true, notice: copy.server.knowledgeBases.pullFailed(repository, pulled.message) }
    }
    // Copied beside where it goes and moved in whole, so a copy cut short is
    // never taken for the repository.
    const staging = `${path}.copying-${randomUUID().slice(0, 8)}`
    try {
      await files.mkdir(dirname(path))
      let cloned = await deps.ghClone(repository, staging)
      if (!cloned.ok && cloned.missing) cloned = await deps.gitClone(repository, staging)
      if (!cloned.ok) return { ready: false, notice: copy.server.knowledgeBases.copyFailed(repository, cloned.message) }
      await files.remove(path)
      await files.rename(staging, path)
      return { ready: true }
    } catch (error) {
      return {
        ready: false,
        notice: copy.server.knowledgeBases.copyFailed(repository, errorMessage(error)),
      }
    } finally {
      await files.remove(staging).catch(() => undefined)
    }
  }

  function ensureRepository(repository: string, path: string): Promise<{ ready: boolean; notice?: string }> {
    const running = syncing.get(path)
    if (running) return running
    const started = syncRepository(repository, path).finally(() => syncing.delete(path))
    syncing.set(path, started)
    return started
  }

  async function chatKnowledge(knowledge: KnowledgeBaseSetting): Promise<ChatKnowledgeBase> {
    if (knowledge.kind === 'mcp') {
      const config = deps.settings.get().mcp?.servers?.[knowledge.serverId]
      if (!config) return { notice: copy.server.knowledgeBases.serverNotInstalled(knowledge.name) }
      return { instruction: knowledgeBaseInstruction(knowledge), mcpServer: await deps.mcpServer(config) }
    }
    if (knowledge.kind === 'repository') {
      // Always the copy under this Studio's data folder, never a path a
      // setting carries: the copy is made, pulled and replaced there alone.
      const copied = { ...knowledge, path: repositoryCopyPath(deps.dataDir(), knowledge.repository) }
      const synced = await ensureRepository(copied.repository, copied.path)
      if (!synced.ready || !(await isFolder(copied.path)))
        return { ...(synced.notice ? { notice: synced.notice } : {}) }
      return {
        instruction: knowledgeBaseInstruction(copied),
        folder: copied.path,
        ...(synced.notice ? { notice: synced.notice } : {}),
      }
    }
    if (!(await isFolder(knowledge.path))) return { notice: copy.server.knowledgeBases.folderMissing(knowledge.path) }
    return { instruction: knowledgeBaseInstruction(knowledge), folder: knowledge.path }
  }

  function settingForChat(chat: { workspaceId: string; workspaceRoot: string }): KnowledgeBaseSetting | null {
    const projectRoot = deps.projectRootOfChat(chat.workspaceId)
    const found = findProjectKnowledge(projectRoot ?? chat.workspaceRoot, deps.settings.get().projectKnowledgeRoots)
    return found ? knowledgeBaseOf(found.projectRoot, found.value) : null
  }

  return {
    async get(folder) {
      const { projectRoot, found } = projectOf(folder)
      const settings = deps.settings.get()
      const folders: string[] = []
      for (const [root, value] of Object.entries(settings.projectKnowledgeRoots ?? {})) {
        const knowledge = value === null ? null : knowledgeBaseOf(root, normalizeProjectKnowledgeValue(value))
        if (knowledge?.kind !== 'folder') continue
        if (!folders.some((seen) => seen.toLowerCase() === knowledge.path.toLowerCase())) folders.push(knowledge.path)
      }
      const mcpServers = Object.values(settings.mcp?.servers ?? {})
        .filter((server): server is McpServerConfig => Boolean(server?.id))
        .map((server) => ({ id: server.id, name: server.name || server.id }))
        .sort((a, b) => a.name.localeCompare(b.name))
      return { ...viewOf(projectRoot, found), choices: { folders, mcpServers } }
    },

    async set(folder, choice) {
      const { projectRoot, found } = projectOf(folder)
      if (choice === null) {
        // The key the project's knowledge base is kept under, which may be an
        // ancestor's that this folder inherits, as well as the project's own.
        const keys = new Set([projectRoot, ...(found ? [found.projectRoot] : [])])
        deps.settings.update({ projectKnowledgeRoots: Object.fromEntries([...keys].map((key) => [key, null])) }, 'ui')
        return { ok: true, view: viewOf(projectRoot, null) }
      }
      let knowledge: KnowledgeBaseSetting
      if (choice.kind === 'folder') {
        if (!isAbsolute(choice.path) || !(await isFolder(choice.path)))
          return { ok: false, message: copy.server.knowledgeBases.noSuchFolder(choice.path) }
        knowledge = { kind: 'folder', path: choice.path }
      } else if (choice.kind === 'repository') {
        knowledge = {
          kind: 'repository',
          repository: choice.repository,
          path: repositoryCopyPath(deps.dataDir(), choice.repository),
        }
      } else {
        const config = deps.settings.get().mcp?.servers?.[choice.serverId]
        if (!config) return { ok: false, message: copy.server.knowledgeBases.noSuchServer }
        knowledge = { kind: 'mcp', serverId: config.id, name: config.name || config.id }
      }
      deps.settings.update({ projectKnowledgeRoots: { [projectRoot]: knowledge } }, 'ui')
      // The copy is made now, so the first chat seldom waits for it.
      if (knowledge.kind === 'repository') void ensureRepository(knowledge.repository, knowledge.path)
      return {
        ok: true,
        view: viewOf(projectRoot, { projectRoot, value: knowledge }),
      }
    },

    async repositories(query) {
      if (!listed || now() - listed.at > REPOSITORIES_FRESH_MS) {
        const answer = await deps.ghRepositories()
        if (!answer.ok)
          return {
            repositories: [],
            note:
              answer.reason === 'missing'
                ? copy.server.knowledgeBases.noGitHubCli
                : answer.reason === 'signed-out'
                  ? copy.server.knowledgeBases.gitHubSignedOut
                  : copy.server.knowledgeBases.gitHubUnreadable,
          }
        listed = {
          at: now(),
          repositories: [...answer.repositories].sort((a, b) => (b.updatedAt ?? 0) - (a.updatedAt ?? 0)),
        }
      }
      const needle = query?.trim().toLowerCase()
      return {
        repositories: needle
          ? listed.repositories.filter((entry) => entry.repository.toLowerCase().includes(needle))
          : listed.repositories,
      }
    },

    async forChat(chat) {
      const knowledge = settingForChat(chat)
      return knowledge ? chatKnowledge(knowledge) : null
    },

    keyForChat(chat) {
      const knowledge = settingForChat(chat)
      if (!knowledge) return null
      return JSON.stringify(
        knowledge.kind === 'mcp'
          ? ['mcp', knowledge.serverId]
          : knowledge.kind === 'repository'
            ? ['repository', knowledge.repository]
            : ['folder', knowledge.path],
      )
    },
  }
}
