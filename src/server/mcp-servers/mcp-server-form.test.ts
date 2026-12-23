import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { randomBytes } from 'node:crypto'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'

import type { McpServerInput } from '../../../packages/studio-protocol/src/public'
import { conversationMcpServer } from '../../main/conversation-launch-service'
import { prepareLaunchIntegration } from '../../main/integrations/launch-integration'
import { createAgentLaunchSettingsStore } from '../../main/launch-settings-store'
import type { McpServerConfig } from '../../shared/electron-api'
import { createStudioKnowledgeBases } from '../agent-setup/knowledge-bases'
import { createDataKeySecretCipher, createUnavailableSecretCipher, type SecretCipher } from '../platform/secret-cipher'
import { createMcpServerForm } from './mcp-server-form'
import { createMcpServerValueStore, MCP_SERVER_VALUES_FILE } from './mcp-server-values'
import { terminalServerValues } from './terminal-server-values'

const KEY = 'made-up-key-0123456789'
let dir: string
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'mcp-form-'))
})
afterEach(() => rmSync(dir, { recursive: true, force: true }))

const dataKey = randomBytes(32)
function open(cipher: SecretCipher | null = createDataKeySecretCipher(dataKey)) {
  const settings = createAgentLaunchSettingsStore({ resolveUserDataDir: () => dir })
  const masked: string[] = []
  const values = createMcpServerValueStore({
    path: join(dir, MCP_SERVER_VALUES_FILE),
    cipher,
    mask: { add: (value) => masked.push(value) },
  })
  settings.subscribe((record) => void values.keepOnly(record.settings.mcp.servers))
  const server = (id: string) => settings.get().mcp.servers[id]!
  return {
    settings,
    values,
    masked,
    server,
    form: createMcpServerForm({ settings, values }),
    given: (id: string) => conversationMcpServer(values.filled(server(id))),
  }
}
const input = (over: Partial<McpServerInput> = {}): McpServerInput => ({
  name: 'My notes',
  command: 'npx',
  argsLine: '-y @vendor/server "/Users/dev/My notes"',
  env: [],
  headers: [],
  ...over,
})
const onDisk = () =>
  ['agent-launch-settings.json', MCP_SERVER_VALUES_FILE].map((name) => readFileSync(join(dir, name), 'utf8')).join('\n')

test('a secret is sealed, kept out of the settings, and given to what starts the server, also after a restart', async () => {
  const f = open()
  const env = [{ name: 'KEY', value: KEY, secret: true }, { name: 'DEBUG', value: 'on' }, { name: 'FROM_HERE' }]
  expect(await f.form.save(input({ env }))).toEqual({ ok: true, id: 'my-notes' })
  expect(f.server('my-notes')).toMatchObject({
    name: 'My notes',
    args: ['-y', '@vendor/server', '/Users/dev/My notes'],
    env: { DEBUG: 'on' },
    envVarNames: ['FROM_HERE'],
    savedEnvNames: ['KEY'],
    enabled: true,
  })
  expect(JSON.stringify(f.settings.getRecord())).not.toContain(KEY)
  expect(onDisk()).not.toContain(KEY)
  expect(f.masked).toEqual([KEY])

  const again = open()
  await again.values.open()
  expect(again.given('my-notes')).toMatchObject({ env: { DEBUG: 'on', KEY }, envVarNames: ['FROM_HERE'] })
})

test('a rename keeps the id, whether the server is on, and where it is used; a value stays until it is replaced or removed', async () => {
  const f = open()
  await f.form.save(input({ env: [{ name: 'KEY', value: KEY, secret: true }] }))
  f.settings.update(
    {
      mcp: { servers: { 'my-notes': { ...f.server('my-notes'), enabled: false, clients: ['cursor'], scope: 'user' } } },
    },
    'ui',
  )
  const id = 'my-notes'
  expect(await f.form.save(input({ id, name: 'Notes', env: [{ name: 'KEY', secret: true }] }))).toEqual({
    ok: true,
    id,
  })
  expect(f.server(id)).toMatchObject({ name: 'Notes', enabled: false, clients: ['cursor'], scope: 'user' })
  expect(f.given(id).env).toEqual({ KEY })
  await f.form.save(input({ id, env: [{ name: 'KEY', value: 'another-made-up-key', secret: true }] }))
  expect(f.given(id).env).toEqual({ KEY: 'another-made-up-key' })
  await f.form.save(input({ id }))
  expect(f.server(id).savedEnvNames).toEqual([])
  expect(f.given(id).env).toBeUndefined()
  expect(JSON.parse(readFileSync(join(dir, MCP_SERVER_VALUES_FILE), 'utf8')).servers).toEqual({})
})

test('a header is given in place of a token variable, and a server changes from a command to an address', async () => {
  const f = open()
  await f.form.save(input())
  const headers = [{ name: 'authorization', value: `Bearer ${KEY}`, secret: true }]
  const url = 'https://example.com/mcp'
  const saved = await f.form.save({ id: 'my-notes', name: 'Notes', url, env: [{ name: 'TOKEN' }], headers })
  expect(saved.ok).toBe(true)
  expect(f.given('my-notes')).toEqual({
    id: 'my-notes',
    name: 'Notes',
    transport: 'http',
    url,
    headers: { authorization: `Bearer ${KEY}` },
  })
  expect(f.masked).toEqual([KEY])
})

test('nothing is saved where nothing can be sealed, and no refusal holds a value', async () => {
  const secret = [{ name: 'KEY', value: KEY, secret: true }]
  for (const cipher of [null, createUnavailableSecretCipher('no keychain')]) {
    const f = open(cipher)
    const before = f.settings.getRecord()
    const refused = await f.form.save(input({ env: secret }))
    expect(refused).toMatchObject({ ok: false, message: expect.stringContaining('no secure storage') })
    expect(f.settings.getRecord()).toBe(before)
    expect((await f.form.save(input({ env: [{ name: 'KEY' }] }))).ok).toBe(true)
  }
  const f = open()
  const failing = createMcpServerForm({
    settings: f.settings,
    values: { ...f.values, put: () => Promise.reject(new Error(`could not write ${KEY}`)) },
  })
  for (const refused of [
    await failing.save(input({ env: secret })),
    await f.form.save(input({ env: [...secret, ...secret] })),
    await f.form.save(input({ argsLine: `"${KEY}` })),
    await f.form.save(input({ command: undefined, url: `ftp://${KEY}` })),
    await f.form.save({
      ...input({ command: undefined, url: 'https://example.com' }),
      headers: [{ name: 'X-Key', value: `${KEY}\n`, secret: true }],
    }),
  ]) {
    expect(refused.ok).toBe(false)
    expect(JSON.stringify(refused)).not.toContain(KEY)
  }
})

test('a server that takes the id of another gets none of its values, and a removed one leaves none', async () => {
  const f = open()
  await f.form.save(input({ env: [{ name: 'KEY', value: KEY, secret: true }] }))
  const { savedEnvNames: _names, savedHeaderNames: _headers, ...older } = f.server('my-notes')
  // A client from before saved values switches it off: the same server, so its names stay.
  f.settings.update({ mcp: { servers: { 'my-notes': { ...older, enabled: false } } } }, 'ui')
  expect(f.given('my-notes').env).toEqual({ KEY })
  f.settings.update({ mcp: { servers: { 'my-notes': { ...older, command: 'other' } } } }, 'ui')
  expect(f.given('my-notes').env).toBeUndefined()
  await vi.waitFor(() => expect(f.values.get('my-notes')).toEqual({ env: {}, headers: {} }))
  expect(onDisk()).not.toContain('"my-notes": "')
})

test("a plugin's server keeps what it runs, and a value that the person types is sealed", async () => {
  const f = open()
  const plugin = {
    ...{
      id: 'tool',
      name: 'Tool',
      transport: 'stdio' as const,
      command: 'tool',
      args: ['run'],
      env: { MODE: 'a', LOG: 'x' },
    },
    ...{ envVarNames: ['KEY'], enabled: true, clients: ['codex'], scope: 'user' as const, riskLevel: 'low' as const },
    ...{ source: 'source' as const, sourceRef: { sourceId: 's', itemId: 'tool', commitSha: '' } },
  }
  f.settings.update({ mcp: { servers: { tool: plugin } } }, 'ui')
  const env = [
    { name: 'MODE', value: 'b' },
    { name: 'LOG', value: 'x' },
    { name: 'KEY', value: KEY, secret: true },
  ]
  await f.form.save({ id: 'tool', name: 'Else', command: 'else', env, headers: [] })
  expect(f.server('tool')).toMatchObject({ name: 'Tool', command: 'tool', args: ['run'], env: { LOG: 'x' } })
  expect(f.server('tool').sourceRef).toEqual(plugin.sourceRef)
  expect(f.given('tool').env).toEqual({ LOG: 'x', MODE: 'b', KEY })
})

test('a terminal gets a value by reference, or not at all where only a plain file would take it', async () => {
  const f = open()
  await f.form.save(input({ env: [{ name: 'KEY', value: KEY, secret: true }] }))
  const at = async (mcpConfig: object, route?: string, over = {}) => {
    const manifest = { mcpConfig, ...(route ? { launchIntegration: { route } } : {}) } as never
    const launch = { client: 'codex', manifest, wsl: false, connector: false, ...over }
    const ready = await terminalServerValues(f.settings.get().mcp, f.values, launch)
    return { value: ready.settings.servers['my-notes']!.env?.KEY, env: ready.env, incomplete: ready.incomplete }
  }
  const variable = 'BUILDDOG_MCP_SECRET_1'
  const byName = { env: { [variable]: KEY }, incomplete: [] }
  expect(await at({ format: 'claude-code' }, 'claude')).toEqual({ value: `\${${variable}}`, ...byName })
  expect(await at({ format: 'opencode' }, 'opencode')).toEqual({ value: `{env:${variable}}`, ...byName })
  expect(await at({ format: 'codex' }, 'codex')).toEqual({ value: KEY, env: {}, incomplete: [] })
  const left = { value: undefined, env: {}, incomplete: ['My notes'] }
  expect(await at({ format: 'codex' })).toEqual(left)
  expect(await at({ format: 'codex' }, 'codex', { connector: true })).toEqual(left)
  expect(await at({ format: 'claude-code' }, 'claude', { wsl: true })).toEqual(left)
  // A terminal that does not start the server is handed nothing of it.
  const none = { value: undefined, env: {}, incomplete: [] }
  expect(await at({ format: 'claude-code' }, 'claude', { client: 'other' })).toEqual(none)
  f.settings.update({ mcp: { servers: { 'my-notes': { ...f.server('my-notes'), enabled: false } } } }, 'ui')
  expect(await at({ format: 'claude-code' }, 'claude')).toEqual(none)
  f.settings.update({ mcp: { servers: { 'my-notes': { ...f.server('my-notes'), enabled: true } } } }, 'ui')
})

test("no saved value reaches Codex's command line, whatever keeps it out of the environment", async () => {
  const f = open()
  const add = (name: string, value: string, secret = true) =>
    f.form.save(input({ name, command: '/bin/echo', env: [{ name: 'API_KEY', value, secret }] }))
  await add('Plain', 'made-up-plain', false)
  await add('Work', `${KEY}-work`)
  await add('Home', `${KEY}-home`)
  // BuildDog's own server has this name, and Codex reads the other one itself.
  const env = [
    { name: 'BUILDDOG_AGENT_CLI', value: `${KEY}-own`, secret: true },
    { name: 'OPENAI_API_KEY', value: `${KEY}-reserved`, secret: true },
  ]
  await f.form.save(input({ name: 'Names', command: '/bin/echo', env }))
  const headers = [{ name: 'X-Key', value: `${KEY}-header`, secret: true }]
  await f.form.save(
    input({ name: 'Web', command: undefined, argsLine: undefined, url: 'https://example.com', headers }),
  )

  const manifest = { mcpConfig: { format: 'codex' }, launchIntegration: { route: 'codex' } } as never
  const launch = { client: 'codex', manifest, wsl: false, connector: false }
  const { settings } = await terminalServerValues(f.settings.get().mcp, f.values, launch)
  const warnings: string[] = []
  const prepared = await prepareLaunchIntegration(
    { workspaceRoot: dir, cli: 'codex', settings, skillIds: [], connectorLaunch: false } as never,
    {
      spec: () => ({ route: 'codex' }),
      isThisMachine: () => true,
      launchFilesDir: () => dir,
      gateway: () => ({ command: '/bin/sh', args: [], env: {} }),
      agentStateSpec: () => null,
      skillSourceDir: () => null,
      gitTracks: async () => false,
      homeDir: () => dir,
      warn: (message: string) => warnings.push(message),
    } as never,
  )
  const integration = prepared.ok ? prepared.integration! : null
  const args = integration!.args.join('\n')
  expect(args).toContain('mcp_servers.home=')
  expect(args).not.toContain(KEY)
  // The first of the three has the name, and the others start without it.
  expect(integration!.env.API_KEY).toBe('made-up-plain')
  expect(Object.values(integration!.env)).toContain(`${KEY}-header`)
  expect(integration!.incompleteServers).toEqual(['Work', 'Home', 'Names'])
  expect(warnings.filter((message) => message.includes('without a saved value'))).toHaveLength(3)
  expect(warnings.join()).not.toContain(KEY)
})

test("a project's knowledge base has its saved value in the first chat after a restart", async () => {
  await open().form.save(input({ env: [{ name: 'KEY', value: KEY, secret: true }] }))
  const f = open()
  const knowledge = { kind: 'mcp' as const, serverId: 'my-notes', name: 'My notes' }
  f.settings.update({ projectKnowledgeRoots: { '/Users/dev/studio': knowledge } }, 'ui')
  const bases = createStudioKnowledgeBases({
    settings: f.settings,
    projectRootOfChat: () => '/Users/dev/studio',
    mcpServer: async (server: McpServerConfig) => conversationMcpServer(await f.values.openedAndFilled(server)),
  } as never)
  const chat = await bases.forChat({ workspaceId: 'w', workspaceRoot: '/Users/dev/studio' })
  expect(chat?.mcpServer?.env).toEqual({ KEY })
})

test('saved values that cannot be read are never written over', async () => {
  const file = join(dir, MCP_SERVER_VALUES_FILE)
  writeFileSync(file, '{"version":1,"servers":{"other":')
  const log = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
  const f = open()
  const result = await f.form.save(input({ env: [{ name: 'KEY', value: KEY, secret: true }] }))
  log.mockRestore()
  expect(result).toMatchObject({ ok: false })
  expect(JSON.stringify(result)).not.toContain(KEY)
  expect(readFileSync(file, 'utf8')).toBe('{"version":1,"servers":{"other":')
  expect(f.settings.get().mcp.servers).toEqual({})
})

test('a saved value that is a folder here or a bare address is left readable in chats, and any other is masked', async () => {
  const plain = [dir, 'https://example.com', 'http://localhost:8080/']
  const secret = [
    join(dir, 'not-there'),
    '/made+up/key0123456789==',
    'https://hooks.example.com/services/made-up',
    'https://user:made-up@example.com',
    'https://example.com/?key=made-up',
    KEY,
  ]
  const env = [...plain, ...secret].map((value, index) => ({ name: `V${index}`, value, secret: true }))
  const f = open()
  await f.form.save(input({ env }))
  expect(f.masked).toEqual(secret)
  expect(f.given('my-notes').env).toMatchObject({ V0: dir })
  const again = open()
  await again.values.open()
  expect(again.masked).toEqual(secret)
})
