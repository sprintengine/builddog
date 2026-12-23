// The MCP servers that a person adds for every project reach every chat,
// whichever agent runs it, and a Claude chat that is already running takes one
// added since over its control channel, without being restarted.

import assert from 'node:assert/strict'
import { test } from 'vitest'

import type { McpServerConfig } from '../shared/ipc/mcp'
import { userWideChatMcpServers } from './conversation-launch-service'
import { withUserMcpServers } from './conversation-runtime'
import { claudeExtensionServerChange, claudeMcpLaunch } from './providers/claude-agent-provider'
import { handedExtensionServers } from './providers/extension-mcp-servers'

function server(over: Partial<McpServerConfig> = {}): McpServerConfig {
  return {
    id: 'stripe',
    name: 'stripe',
    transport: 'http',
    args: [],
    url: 'https://mcp.stripe.com',
    envVarNames: [],
    enabled: true,
    required: false,
    clients: ['claude-code', 'codex'],
    scope: 'user',
    ...over,
  } as McpServerConfig
}

test('a server for every project reaches every chat when it is on, whichever CLIs its config is written for', () => {
  const servers = {
    stripe: server(),
    here: server({ id: 'here', scope: 'workspace' }),
    off: server({ id: 'off', enabled: false }),
    codexOnly: server({ id: 'codexOnly', clients: ['codex'] }),
  }
  assert.deepEqual(
    userWideChatMcpServers(servers).map((s) => s.id),
    ['stripe', 'codexOnly'],
  )
  assert.deepEqual(userWideChatMcpServers(undefined), [])
})

test('a server that the person described by hand reaches their chats, and one that lives in a project does not', () => {
  // As the form and the import from a CLI's own settings save one, and have saved it before.
  const byHand = server({ id: 'by-hand', scope: 'workspace', source: 'custom' })
  // As a plugin whose files were copied into one project saves one.
  const inOneProject = server({
    id: 'in-one-project',
    scope: 'workspace',
    source: 'source',
    sourceRef: { sourceId: 'src', itemId: 'item', commitSha: '', pluginRoot: '/Users/dev/app/.plugins/item' },
  })
  const servers = { 'by-hand': byHand, 'in-one-project': inOneProject }
  assert.deepEqual(
    userWideChatMcpServers(servers).map((s) => s.id),
    ['by-hand'],
  )
  assert.deepEqual(userWideChatMcpServers({ 'by-hand': { ...byHand, enabled: false } }), [])
})

test("an extension's server keeps its name over the person's own", () => {
  const extension = { id: 'stripe', name: 'stripe', transport: 'stdio' as const, command: 'ext' }
  const merged = withUserMcpServers(
    { mcpServers: [extension], pluginDirs: [] },
    userWideChatMcpServers({ stripe: server(), linear: server({ id: 'linear' }) }),
  )
  assert.deepEqual(
    merged.mcpServers.map((s) => [s.id, s.transport]),
    [
      ['stripe', 'stdio'],
      ['linear', 'http'],
    ],
  )
})

test('a running Claude chat takes a server added since it started, without a restart', () => {
  const started = { handed: handedExtensionServers([]), commandLine: new Set<string>() }
  const now = userWideChatMcpServers({ stripe: server() })
  const change = claudeExtensionServerChange(started, [], now)
  assert.equal(change.kind, 'reconfigure')
  if (change.kind === 'reconfigure') assert.ok('stripe' in change.control)
})

test("a person's server keeps its own ${NAME} references for the CLI to expand", () => {
  const own = userWideChatMcpServers({
    linear: server({ id: 'linear', headers: { Authorization: 'Bearer ${LINEAR_TOKEN}' } }),
  })
  const launch = claudeMcpLaunch(null, [], own)
  assert.ok(JSON.stringify(launch.commandLine.linear).includes('${LINEAR_TOKEN}'))
  assert.equal(Object.values(launch.env).includes('Bearer ${LINEAR_TOKEN}'), false)
})
