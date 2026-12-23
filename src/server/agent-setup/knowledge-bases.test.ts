import { describe, expect, test, vi } from 'vitest'

import {
  applyAgentLaunchSettingsPatch,
  emptyAgentLaunchSettings,
  type AgentLaunchSettings,
  type AgentLaunchSettingsPatch,
} from '../../shared/launch-settings'
import type { McpServerConfig } from '../../shared/ipc/mcp'
import { createStudioKnowledgeBases, repositoryCopyPath, type StudioKnowledgeBasesDeps } from './knowledge-bases'

const DOCS_SERVER = {
  id: 'docs-search',
  name: 'docs-search',
  transport: 'stdio',
  command: 'docs-mcp',
} as McpServerConfig

function harness(options: { folders?: string[]; settings?: Partial<AgentLaunchSettings> } = {}) {
  let settings: AgentLaunchSettings = { ...emptyAgentLaunchSettings(), ...options.settings }
  const folders = new Set(options.folders ?? [])
  const deps: StudioKnowledgeBasesDeps = {
    settings: {
      get: () => settings,
      update: (patch: AgentLaunchSettingsPatch) => {
        settings = applyAgentLaunchSettingsPatch(settings, patch)
      },
    },
    dataDir: () => '/Users/dev/.data',
    projectRootOf: (folder) => (folder.startsWith('/Users/dev/.worktrees/studio-') ? '/Users/dev/studio' : null),
    projectRootOfChat: (workspaceId) => (workspaceId === 'ws-studio' ? '/Users/dev/studio' : null),
    mcpServer: async (config) => ({ id: config.id, name: config.name, transport: config.transport }),
    ghClone: vi.fn(async (_repository: string, into: string) => {
      folders.add(into)
      folders.add(`${into}/.git`)
      return { ok: true as const }
    }),
    gitClone: vi.fn(async () => ({ ok: true as const })),
    gitPull: vi.fn(async () => ({ ok: true as const })),
    ghRepositories: vi.fn(async () => ({
      ok: true as const,
      repositories: [
        { repository: 'acme/handbook', updatedAt: 1 },
        { repository: 'acme/studio-knowledge', updatedAt: 5 },
      ],
    })),
    isFolder: async (path) => folders.has(path),
    files: {
      mkdir: async () => undefined,
      remove: async (path) => {
        for (const entry of [...folders]) if (entry === path || entry.startsWith(`${path}/`)) folders.delete(entry)
      },
      rename: async (from, to) => {
        for (const entry of [...folders])
          if (entry === from || entry.startsWith(`${from}/`)) {
            folders.delete(entry)
            folders.add(to + entry.slice(from.length))
          }
      },
    },
    home: () => '/Users/dev',
    now: () => 1_000_000,
  }
  return { bases: createStudioKnowledgeBases(deps), deps, settings: () => settings, folders }
}

describe('setting a knowledge base', () => {
  test('a folder is kept for the project the chat folder belongs to, a worktree’s included', async () => {
    const { bases, settings } = harness({ folders: ['/Users/dev/notes'] })
    const set = await bases.set('/Users/dev/.worktrees/studio-ab12', { kind: 'folder', path: '/Users/dev/notes' })
    expect(set).toEqual({
      ok: true,
      view: {
        projectRoot: '/Users/dev/studio',
        knowledgeBase: { kind: 'folder', path: '/Users/dev/notes' },
        home: '/Users/dev',
      },
    })
    expect(settings().projectKnowledgeRoots).toEqual({
      '/Users/dev/studio': { kind: 'folder', path: '/Users/dev/notes' },
    })
  })

  test('a folder that is not there is refused in words, and nothing is written', async () => {
    const { bases, settings } = harness()
    const set = await bases.set('/Users/dev/studio', { kind: 'folder', path: '/Users/dev/missing' })
    expect(set.ok).toBe(false)
    expect(settings().projectKnowledgeRoots).toEqual({})
  })

  test('a repository is kept as a local copy in the data folder, copied at once', async () => {
    const { bases, deps, settings } = harness()
    await bases.set('/Users/dev/studio', { kind: 'repository', repository: 'acme/handbook' })
    const path = repositoryCopyPath('/Users/dev/.data', 'acme/handbook')
    expect(settings().projectKnowledgeRoots['/Users/dev/studio']).toEqual({
      kind: 'repository',
      repository: 'acme/handbook',
      path,
    })
    await vi.waitFor(() => expect(deps.ghClone).toHaveBeenCalledOnce())
  })

  test('an MCP server must be installed on the machine, and its name is kept', async () => {
    const { bases, settings } = harness({
      settings: { mcp: { syncEnabled: false, servers: { [DOCS_SERVER.id]: DOCS_SERVER } } },
    })
    expect((await bases.set('/Users/dev/studio', { kind: 'mcp', serverId: 'nope' })).ok).toBe(false)
    await bases.set('/Users/dev/studio', { kind: 'mcp', serverId: 'docs-search' })
    expect(settings().projectKnowledgeRoots['/Users/dev/studio']).toEqual({
      kind: 'mcp',
      serverId: 'docs-search',
      name: 'docs-search',
    })
  })

  test('removing it takes away the key it was kept under, an older relative folder included', async () => {
    const { bases, settings } = harness({ settings: { projectKnowledgeRoots: { '/Users/dev/studio': 'docs/kb' } } })
    const view = await bases.get('/Users/dev/studio')
    expect(view.knowledgeBase).toEqual({ kind: 'folder', path: '/Users/dev/studio/docs/kb' })
    await bases.set('/Users/dev/studio', null)
    expect(settings().projectKnowledgeRoots).toEqual({})
  })
})

describe('what can be picked', () => {
  test('folders already used by any project, and the installed MCP servers by name only', async () => {
    const { bases } = harness({
      settings: {
        projectKnowledgeRoots: {
          '/Users/dev/studio': { kind: 'folder', path: '/Users/dev/notes' },
          '/Users/dev/site': 'kb',
          '/Users/dev/docs': { kind: 'mcp', serverId: 'docs-search', name: 'docs-search' },
        },
        mcp: { syncEnabled: false, servers: { [DOCS_SERVER.id]: { ...DOCS_SERVER, env: { TOKEN: 'secret' } } } },
      },
    })
    const view = await bases.get('/Users/dev/other')
    expect(view.knowledgeBase).toBeNull()
    expect(view.choices).toEqual({
      folders: ['/Users/dev/notes', '/Users/dev/site/kb'],
      mcpServers: [{ id: 'docs-search', name: 'docs-search' }],
    })
  })

  test('repositories, most recently pushed first, filtered by what is typed; asked of GitHub once', async () => {
    const { bases, deps } = harness()
    expect((await bases.repositories()).repositories.map((entry) => entry.repository)).toEqual([
      'acme/studio-knowledge',
      'acme/handbook',
    ])
    expect((await bases.repositories('hand')).repositories.map((entry) => entry.repository)).toEqual(['acme/handbook'])
    expect(deps.ghRepositories).toHaveBeenCalledOnce()
  })

  test('a machine with no GitHub CLI says so, and lists none', async () => {
    const { bases, deps } = harness()
    vi.mocked(deps.ghRepositories).mockResolvedValueOnce({ ok: false, reason: 'missing' })
    const answer = await bases.repositories()
    expect(answer.repositories).toEqual([])
    expect(answer.note).toMatch(/GitHub CLI isn't installed/)
  })
})

describe('a chat starting', () => {
  test('is told where a folder is and may read it', async () => {
    const { bases } = harness({
      folders: ['/Users/dev/notes'],
      settings: { projectKnowledgeRoots: { '/Users/dev/studio': { kind: 'folder', path: '/Users/dev/notes' } } },
    })
    expect(
      await bases.forChat({ workspaceId: 'ws-studio', workspaceRoot: '/Users/dev/.worktrees/studio-ab12' }),
    ).toEqual({
      instruction: 'A knowledge base is configured at /Users/dev/notes.',
      folder: '/Users/dev/notes',
    })
  })

  test('a folder not on this machine starts the chat without it, and says so', async () => {
    const { bases } = harness({
      settings: { projectKnowledgeRoots: { '/Users/dev/studio': { kind: 'folder', path: '/Users/dev/notes' } } },
    })
    const knowledge = await bases.forChat({ workspaceId: 'ws-studio', workspaceRoot: '/Users/dev/studio' })
    expect(knowledge?.instruction).toBeUndefined()
    expect(knowledge?.notice).toMatch(/isn't on this machine/)
  })

  test('a project with none is given nothing', async () => {
    const { bases } = harness()
    expect(await bases.forChat({ workspaceId: 'ws-other', workspaceRoot: '/Users/dev/other' })).toBeNull()
  })

  test('a repository is pulled first; a pull that fails still points at the copy, and says so', async () => {
    const path = repositoryCopyPath('/Users/dev/.data', 'acme/handbook')
    const { bases, deps } = harness({
      folders: [path, `${path}/.git`],
      settings: {
        projectKnowledgeRoots: { '/Users/dev/studio': { kind: 'repository', repository: 'acme/handbook', path } },
      },
    })
    // Pulled before each chat, however close together they start.
    await bases.forChat({ workspaceId: 'ws-studio', workspaceRoot: '/Users/dev/studio' })
    await bases.forChat({ workspaceId: 'ws-studio', workspaceRoot: '/Users/dev/studio' })
    expect(deps.gitPull).toHaveBeenCalledTimes(2)
    vi.mocked(deps.gitPull).mockResolvedValueOnce({ ok: false, message: 'fatal: could not read from remote' })
    const knowledge = await bases.forChat({ workspaceId: 'ws-studio', workspaceRoot: '/Users/dev/studio' })
    expect(deps.gitPull).toHaveBeenCalledWith(path)
    expect(knowledge?.instruction).toBe(`A knowledge base is configured at ${path}.`)
    expect(knowledge?.folder).toBe(path)
    expect(knowledge?.notice).toMatch(/Couldn't update the knowledge base acme\/handbook/)
  })

  test('a repository with no copy yet is copied, with git where there is no GitHub CLI', async () => {
    const path = repositoryCopyPath('/Users/dev/.data', 'acme/handbook')
    const { bases, deps, folders } = harness({
      settings: {
        projectKnowledgeRoots: { '/Users/dev/studio': { kind: 'repository', repository: 'acme/handbook', path } },
      },
    })
    vi.mocked(deps.ghClone).mockResolvedValueOnce({ ok: false, message: '', missing: true })
    vi.mocked(deps.gitClone).mockImplementationOnce(async (_repository, into) => {
      folders.add(into)
      return { ok: true }
    })
    const knowledge = await bases.forChat({ workspaceId: 'ws-studio', workspaceRoot: '/Users/dev/studio' })
    expect(deps.gitClone).toHaveBeenCalledOnce()
    expect(knowledge?.folder).toBe(path)
  })

  test('a repository is read from the copy in this data folder, whatever path the setting carries', async () => {
    const path = repositoryCopyPath('/Users/dev/.data', 'acme/handbook')
    const { bases, deps } = harness({
      folders: [path, `${path}/.git`, '/Users/dev/important'],
      settings: {
        projectKnowledgeRoots: {
          '/Users/dev/studio': { kind: 'repository', repository: 'acme/handbook', path: '/Users/dev/important' },
        },
      },
    })
    const knowledge = await bases.forChat({ workspaceId: 'ws-studio', workspaceRoot: '/Users/dev/studio' })
    expect(knowledge?.folder).toBe(path)
    expect(deps.gitPull).toHaveBeenCalledWith(path)
  })

  test('an MCP server is started with the chat', async () => {
    const { bases } = harness({
      settings: {
        projectKnowledgeRoots: { '/Users/dev/studio': { kind: 'mcp', serverId: 'docs-search', name: 'docs-search' } },
        mcp: { syncEnabled: false, servers: { [DOCS_SERVER.id]: DOCS_SERVER } },
      },
    })
    expect(await bases.forChat({ workspaceId: 'ws-studio', workspaceRoot: '/Users/dev/studio' })).toEqual({
      instruction: 'A knowledge base is available through the docs-search MCP server.',
      mcpServer: { id: 'docs-search', name: 'docs-search', transport: 'stdio' },
    })
  })
})

test('the key a chat compares follows the setting, and reads nothing else', async () => {
  const { bases, deps } = harness({ folders: ['/Users/dev/notes'] })
  const chat = { workspaceId: 'ws-studio', workspaceRoot: '/Users/dev/.worktrees/studio-ab12' }
  expect(bases.keyForChat(chat)).toBeNull()
  await bases.set('/Users/dev/studio', { kind: 'folder', path: '/Users/dev/notes' })
  expect(bases.keyForChat(chat)).toBe('["folder","/Users/dev/notes"]')
  await bases.set('/Users/dev/studio', null)
  expect(bases.keyForChat(chat)).toBeNull()
  expect(deps.gitPull).not.toHaveBeenCalled()
})
