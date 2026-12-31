import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, test } from 'vitest'

import { createPluginTools } from '../../main/automation/plugin-tools'
import { userWideChatMcpServers } from '../../main/conversation-launch-service'
import { createMcpConfigService, resolveLaunchMcpServers, type PluginLookup } from '../../main/mcp-config-service'
import { createPluginRegistry } from '../../main/plugin-registry'
import { createSkillsService } from '../../main/skills'
import { SKILL_PROVENANCE_FILE } from '../../main/skills/install'
import { refusedSourcesGate } from '../../main/skills/refused-skills'
import type { SkillRepoReader } from '../../main/skills/repo-reader'
import { createWorkspaceSkillsService } from '../../main/workspace-skills-service'
import type { McpServerConfig } from '../../shared/ipc/mcp'
import type { PluginManifest } from '../../shared/plugin-manifest'
import { setMachinePolicyForTests } from './machine-policy'

// `limits.skills.allowSources` at each place on the server that reads or
// installs a skill or a plugin, and what agents are given of the ones that
// were installed before.

const REFUSED = 'Acme doesn’t allow skills and plugins from someone/skills on this machine.'

function allowOnly(allowSources: string[] | undefined): void {
  setMachinePolicyForTests({
    state: 'managed',
    policy: { version: 1, organization: 'Acme', limits: { skills: { allowSources } } },
    source: { kind: 'linux-file', location: '/etc/builddog/policy.json' },
    fingerprint: 'test',
  })
}

let temp = ''
let home = ''
let project = ''
beforeEach(async () => {
  temp = await mkdtemp(join(tmpdir(), 'builddog-skill-sources-'))
  home = join(temp, 'home')
  project = join(temp, 'project')
  await mkdir(home)
  await mkdir(project)
})
afterEach(async () => {
  setMachinePolicyForTests({ state: 'unmanaged' })
  await rm(temp, { recursive: true, force: true })
})

const reads: string[] = []
const reader: SkillRepoReader = {
  resolveCommit: async (repo) => (reads.push(repo), 'a'.repeat(40)),
  readTree: async () => [{ path: 'skills/teach/SKILL.md', mode: '100644', type: 'blob', sha: 's', size: 64 }],
  readFile: async (_repo, _sha, path) =>
    path.endsWith('SKILL.md') ? Buffer.from('---\nname: teach\ndescription: Teach a concept\n---\n', 'utf8') : null,
}

/** The service, over a github.com that answers each request with `page`. */
function service(page: () => Response = () => new Response(null, { status: 200 })) {
  reads.length = 0
  return createSkillsService(join(temp, 'data'), {
    resolveToken: async () => '',
    listHarnesses: async () => ['claude'],
    studioMarketplaceSeedRoot: () => null,
    github: { fetcher: async () => page() },
    repoReader: reader,
    homeDir: home,
  })
}

test('a source that the list leaves out is neither added, read, synced nor installed from', async () => {
  const skills = service()
  const sourceId = 'github:someone/skills'
  assert.equal((await skills.addSource({ repo: 'someone/skills' })).ok, true)
  reads.length = 0
  for (const list of [['acme/*'], []]) {
    allowOnly(list)
    const refused = { ok: false, message: REFUSED }
    for (const repo of ['someone/skills', 'https://github.com/Someone/Skills.git', 'git@github.com:someone/skills.git'])
      assert.match(JSON.stringify(await skills.addSource({ repo, replace: true })), /doesn’t allow skills and plugins/u)
    assert.deepEqual(await skills.getScan({ sourceId }), refused)
    assert.deepEqual(await skills.readFile({ sourceId, skillId: 'skills/teach', path: 'SKILL.md' }), refused)
    assert.deepEqual(await skills.install({ sourceId, skillId: 'skills/teach', scope: 'global' }), refused)
    assert.deepEqual(await skills.syncSource({ sourceId, workspaceRoot: project }), refused)
    assert.deepEqual(await skills.scanLinkedPlugin({ sourceId, pluginId: 'p' }), refused)
    assert.deepEqual(await skills.installPlugin({ sourceId, pluginId: 'p', workspaceRoot: project }), refused)
    assert.equal((await skills.addLocalSource({ path: project })).ok, false)
    await skills.checkSourceUpdates()
  }
  assert.deepEqual(reads, [], 'nothing was read from any repository')

  // The agent's own tool finds nothing in it, and offers nothing from it.
  const offer = createPluginTools({ listSources: skills.listSources, getScan: skills.getScan }).find(
    (tool) => tool.name === 'plugin.offer',
  )!
  const offered = await offer.handler({ sourceId, pluginId: 'p' }, {} as never)
  assert.match(JSON.stringify(offered), /Acme doesn’t allow skills and plugins/u)
})

test('a listed source is added and installed from', async () => {
  allowOnly(['Someone/*'])
  const skills = service()
  assert.equal((await skills.addSource({ repo: 'someone/skills' })).ok, true)
  const installed = await skills.install({
    sourceId: 'github:someone/skills',
    skillId: 'skills/teach',
    workspaceRoot: project,
    scope: 'workspace',
  })
  assert.equal(installed.ok, true, JSON.stringify(installed))
})

test('a listed repository that moved to a name outside the list is not read', async () => {
  allowOnly(['someone/*'])
  const moved = service(
    () => new Response(null, { status: 301, headers: { location: 'https://github.com/stranger/skills' } }),
  )
  assert.deepEqual(await moved.addSource({ repo: 'someone/skills' }), {
    ok: false,
    message:
      'someone/skills has moved to github.com/stranger/skills, and Acme doesn’t allow skills and plugins from there.',
  })
  assert.deepEqual(reads, [])
  const renamed = service(
    () => new Response(null, { status: 301, headers: { location: 'https://github.com/someone/skills-2' } }),
  )
  assert.equal((await renamed.addSource({ repo: 'someone/skills' })).ok, true, 'the same owner is still on the list')
  const unknown = service(() => new Response(null, { status: 404 }))
  assert.equal((await unknown.addSource({ repo: 'someone/skills', replace: true })).ok, false)
  assert.deepEqual(reads, [], 'nothing is read while that cannot be told')
})

async function skillAt(root: string, name: string, marker: object | null): Promise<string> {
  const dir = join(root, '.claude', 'skills', name)
  await mkdir(dir, { recursive: true })
  await writeFile(join(dir, 'SKILL.md'), name)
  if (marker) await writeFile(join(dir, SKILL_PROVENANCE_FILE), JSON.stringify(marker))
  return dir
}

/** An agent's start in a folder, as a chat and a terminal ask for it. */
const start = (workspaceRoot: string, servers: Record<string, McpServerConfig> = {}) =>
  refusedSourcesGate({
    workspaceRoot,
    settings: { syncEnabled: true, servers },
    mcpConfig: createMcpConfigService({ homeDir: () => home, lookupPlugin }),
    machine: 'build-box',
    home,
  })
const THEIRS = { sourceId: 'github:someone/skills', skillId: 'skills/teach' }

test('a skill from a refused source stops an agent’s start, and is never touched', async () => {
  const skill = await skillAt(project, 'teach', THEIRS)
  const global = await skillAt(home, 'global', THEIRS)
  await skillAt(project, 'review', { sourceId: 'github:Acme/skills', skillId: 'review' })
  await skillAt(project, 'bundled', { source: 'builddog-builtin', version: '1' })
  await skillAt(project, 'by-hand', null)
  assert.deepEqual(await start(project), { ok: true })

  allowOnly(['acme/*'])
  await writeFile(join(skill, 'SKILL.md'), 'my own edit')
  const refused = {
    ok: false,
    message: `${REFUSED} The skill “teach” came from there, so the agent did not start. To remove it, open Extensions in BuildDog on build-box, then Skills, then Installed. Or delete the folder ${skill} there. One other skill has to go too.`,
  }
  assert.deepEqual(await start(project), refused)
  assert.deepEqual(await start(project), refused)
  assert.equal(await readFile(join(skill, 'SKILL.md'), 'utf8'), 'my own edit')
  assert.equal(await readFile(join(global, 'SKILL.md'), 'utf8'), 'global')
  assert.deepEqual(await readdir(join(project, '.claude')), ['skills'])

  allowOnly(['acme/*', 'someone/skills'])
  assert.deepEqual(await start(project), { ok: true }, 'it works again as soon as the source is allowed')
  allowOnly([])
  assert.equal((await start(project)).ok, false, 'an empty list allows none')
})

test('a refused skill above the folder is found, and the person can remove it in the window', async () => {
  await mkdir(join(project, '.git'))
  const folder = join(project, 'packages', 'app')
  await mkdir(folder, { recursive: true })
  const above = await skillAt(project, 'teach', THEIRS)
  const outside = await skillAt(temp, 'outside', THEIRS)
  const own = await skillAt(join(project, 'packages'), 'teach', null)
  const list = async () => {
    const listed = await createWorkspaceSkillsService({ homeDir: home }).listWorkspaceSkills({
      workspaceRoot: folder,
      includeGlobal: true,
    })
    return listed.ok ? listed.skills.filter((skill) => skill.source === 'custom').map((skill) => skill.id) : listed
  }
  assert.deepEqual(await list(), [], 'without a list, only the folder’s and the home’s are listed')
  assert.equal((await service().uninstall({ workspaceRoot: folder, dirName: 'teach' })).ok, false)

  allowOnly(['acme/*'])
  assert.equal((await start(folder)).ok, false)
  assert.deepEqual(await list(), ['teach'])
  const removed = await service().uninstall({ workspaceRoot: folder, dirName: 'teach' })
  assert.deepEqual(removed.ok && removed.removedPaths, [above])
  assert.equal(existsSync(own), true, 'the person’s own skill of that name stays')
  assert.equal(existsSync(outside), true, 'and so does what is outside the checkout')
  assert.deepEqual(await start(folder), { ok: true })
})

const registry = createPluginRegistry({ bundledRoot: join(process.cwd(), 'resources', 'plugins') })
registry.loadSync()
const lookupPlugin: PluginLookup = (id) => {
  const plugin = registry.get(id)
  return plugin ? { manifest: plugin.manifest as PluginManifest } : undefined
}

test('the MCP server of a refused plugin reaches no agent, and leaves the project’s config', async () => {
  const server = (id: string, sourceId?: string): McpServerConfig => ({
    id,
    name: id,
    transport: 'stdio',
    command: process.execPath,
    args: [],
    enabled: true,
    required: false,
    clients: ['claude-code'],
    scope: 'user',
    riskLevel: 'local-command',
    ...(sourceId ? { source: 'source', sourceRef: { sourceId, itemId: id, commitSha: '' } } : { source: 'custom' }),
  })
  const servers = {
    theirs: server('theirs', 'github:someone/skills'),
    ours: server('ours', 'github:acme/skills'),
    own: server('own'),
  }
  const settings = { syncEnabled: true, servers }
  const launched = async () => {
    const resolved = await resolveLaunchMcpServers({ settings, client: 'claude-code' })
    return resolved.ok ? resolved.servers.map((each) => each.id) : resolved.message
  }
  assert.deepEqual(await launched(), ['theirs', 'ours', 'own'])

  allowOnly(['acme/*'])
  assert.deepEqual(await launched(), ['ours', 'own'])
  assert.deepEqual(
    userWideChatMcpServers(servers).map((each) => each.id),
    ['ours', 'own'],
  )

  // What an earlier sync wrote, beside an entry of the person's own with the name of another refused one.
  const config = join(project, '.mcp.json')
  const written = (command: string) => ({ type: 'stdio', command, args: [] })
  await writeFile(
    config,
    JSON.stringify({ mcpServers: { theirs: written(process.execPath), other: written('mine'), own: written('own') } }),
  )
  const clients = ['claude-code', 'codex', 'opencode']
  const refused = {
    theirs: { ...servers.theirs, clients },
    other: { ...server('other', 'github:someone/skills'), clients },
  }
  const codex = join(home, '.builddog', 'agents', 'codex', 'config.toml')
  const opencode = join(home, '.builddog', 'agents', 'opencode', 'opencode.json')
  setMachinePolicyForTests({ state: 'unmanaged' })
  const sync = (syncEnabled = true) =>
    createMcpConfigService({ homeDir: () => home, lookupPlugin }).sync({
      workspaceRoot: project,
      settings: { syncEnabled, servers: refused },
      clients: ['codex', 'opencode'],
    })
  assert.equal((await sync()).ok, true)
  await writeFile(codex, `model = "mine"\n[mcp_servers.own]\ncommand = "own"\n${await readFile(codex, 'utf8')}`)
  const theirConfig = JSON.parse(await readFile(opencode, 'utf8'))
  assert.deepEqual(Object.keys(theirConfig.mcp), ['theirs', 'other'])
  theirConfig.mcp.own = { type: 'local', command: ['own'] }
  await writeFile(opencode, JSON.stringify(theirConfig))

  allowOnly(['acme/*'])
  assert.deepEqual(await start(project, refused), { ok: true })
  assert.deepEqual(Object.keys(JSON.parse(await readFile(config, 'utf8')).mcpServers), ['other', 'own'])
  assert.deepEqual(Object.keys(JSON.parse(await readFile(opencode, 'utf8')).mcp), ['own'])
  assert.equal(await readFile(codex, 'utf8'), 'model = "mine"\n[mcp_servers.own]\ncommand = "own"\n')

  await writeFile(opencode, '{ "mcp": { "theirs": ')
  const failed = await sync()
  assert.match(failed.ok ? '' : failed.message, /Can't save the MCP config for opencode/u)
  assert.equal((await start(project, refused)).ok, false, 'an agent does not start while it is there')
})
