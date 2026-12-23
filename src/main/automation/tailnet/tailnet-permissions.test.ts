import { removeTestFolder, testDatabaseAt } from '../../../../tests/studio-database'
import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'vitest'

import gatewayToolsList from '../__fixtures__/gateway-tools-list.json'
import {
  STUDIO_PERMISSIONS,
  authorizeStudioAccess,
  isStudioPermission,
} from '../../../../packages/studio-protocol/src/permissions'
import {
  TAILNET_SCOPES,
  TAILNET_SCOPE_PERMISSIONS,
  tailnetDevicePrincipal,
  tailnetScopeGrantsAccess,
  type TailnetScope,
} from '../../../shared/tailnet'
import { createTailnetDeviceStore } from './tailnet-devices'
import { prepareStudioDatabase, STUDIO_DATABASE_FILENAME } from '../../../server/db/database'
import { tailnetDeviceRouteOf, tailnetUpgradeRouteOf } from './tailnet-gateway-server'
import {
  TAILNET_IDENTITY_PATH,
  TAILNET_STREAM_PATH,
  TAILNET_STUDIO_PATH,
  TAILNET_MCP_PATH,
  TAILNET_WS_TICKET_PATH,
} from './tailnet-routes'
import { TAILNET_ROUTE_ACCESS, tailnetToolAccess, type TailnetDeviceRoute } from './tailnet-scopes'

// What a paired device (another desktop, the phone) may ask, before and after
// every check went through `authorizeStudioAccess`. The oracles below are the
// checks as they stood, frozen, and every set of the six family scopes is held
// to them for every route and tool. `machine:operate` came later, and is
// judged by its own tests below.

const FAMILY_SCOPES = TAILNET_SCOPES.filter((scope) => scope !== 'machine:operate')

function* scopeSubsets(): Generator<TailnetScope[]> {
  for (let mask = 0; mask < 1 << FAMILY_SCOPES.length; mask++)
    yield FAMILY_SCOPES.filter((_scope, index) => (mask & (1 << index)) !== 0)
}

const legacy = (scopes: TailnetScope[], needed: TailnetScope) => tailnetScopeGrantsAccess(new Set(scopes), needed)

// The tool rule as it stood before permissions, copied, so the live rule is
// held to it rather than to itself.
const LEGACY_TERMINAL_LAUNCH_TOOLS = new Set(['terminal.create', 'agent.launch'])
const LEGACY_CHAT_TO_CHAT_TOOLS = new Set([
  'conversation.send',
  'conversation.read',
  'conversation.wait',
  'conversation.interrupt',
  'subagent.start',
  'subagent.status',
  'subagent.resume',
  'subagent.cancel',
])
const LEGACY_CHAT_LIFECYCLE_TOOLS = new Set([
  'conversation.settle',
  'conversation.visit',
  'conversation.mark_unread',
  'conversation.snooze',
  'conversation.highlight',
  'conversation.auto_settle',
])
const RENAMED_TOOLS: Readonly<Record<string, string>> = {
  'extension.list': 'module.list',
  'extension.status': 'module.status',
}
function legacyLocalOnly(toolName: string): boolean {
  return (
    toolName.startsWith('tailnet.') ||
    LEGACY_TERMINAL_LAUNCH_TOOLS.has(toolName) ||
    toolName.startsWith('pull_request.') ||
    toolName.startsWith('local_server.') ||
    toolName.startsWith('extension.') ||
    toolName.startsWith('plugin.') ||
    toolName.startsWith('worktree.') ||
    LEGACY_CHAT_TO_CHAT_TOOLS.has(toolName) ||
    toolName.startsWith('visual.') ||
    // Since `schedules.*` on the protocol: a device's way to the schedules.
    toolName.startsWith('schedule.') ||
    // Since `conversation.settle` and `chat-lifecycle` on the protocol: a device's way to a chat's record.
    LEGACY_CHAT_LIFECYCLE_TOOLS.has(toolName) ||
    toolName.startsWith('terminal.') ||
    // Since a device was found reading the person's in-app browser pane: the agents' tools here alone.
    toolName.startsWith('browser.') ||
    // Since agents compact their own chats: a device has no chat of its own.
    toolName === 'conversation.compact' ||
    // Since agents show files in their chats: a device saves them with `fileViews.*`.
    toolName.startsWith('file.') ||
    // Since agents draw surfaces in their chats: a device follows and answers them with `agentSurfaces.*`.
    toolName.startsWith('surface.') ||
    // Since agents ask for secrets in their chats: a device answers with `agentSecrets.*`, and no tool does.
    toolName.startsWith('secret.') ||
    // Since agents list the places for a chat's container: it names this desktop's SSH machines and runs ssh to them.
    toolName === 'container.places' ||
    // Since agents list the other machines and their chats: a device is not relayed through this desktop to them.
    toolName === 'machine.list' ||
    // Since Dog took messages from agents: a device talks to his chat as to any chat.
    toolName === 'dog.message'
  )
}
function legacyRequiredScopeForTool(toolName: string, isMutation: boolean): TailnetScope {
  if (toolName.startsWith('conversation.')) return isMutation ? 'conversation:operate' : 'conversation:read'
  return isMutation ? 'workspace:operate' : 'workspace:read'
}

/** Each route's check, as the gateway wrote it by hand. */
const LEGACY_ROUTES: { [R in TailnetDeviceRoute]: (scopes: TailnetScope[]) => boolean } = {
  identity: () => true,
  'ws-ticket': () => true,
  mcp: () => true,
  stream: () => true,
  // Newer still: the Studio protocol, whose methods are judged one by one by the Studio router.
  studio: () => true,
  // A chat container's Studio, carried by this desktop: judged there, by the grant its ticket names.
  relay: (scopes) => tailnetDevicePrincipal(scopes).owner || scopes.some((scope) => scope.startsWith('conversation:')),
}

test('each of the six family scopes carries only permissions from the closed set, and none a device was never given', () => {
  for (const scope of TAILNET_SCOPES)
    for (const permission of TAILNET_SCOPE_PERMISSIONS[scope]) assert.equal(isStudioPermission(permission), true)
  const carried = new Set(FAMILY_SCOPES.flatMap((scope) => TAILNET_SCOPE_PERMISSIONS[scope]))
  for (const permission of [
    'filesystem:read',
    'filesystem:write',
    'settings:write',
    'environment:maintain',
    'conversation:create',
    'tools:offer',
  ])
    assert.equal(carried.has(permission as never), false, permission)
  assert.equal(tailnetDevicePrincipal(FAMILY_SCOPES).owner, false, 'a device on its families is never an owner')
})

test('machine:operate makes the device the owner, with every permission but deciding who reaches this machine', () => {
  for (const scopes of [['machine:operate'], TAILNET_SCOPES] as const) {
    const principal = tailnetDevicePrincipal(scopes)
    assert.equal(principal.owner, true)
    assert.deepEqual(
      [...principal.permissions].sort(),
      STUDIO_PERMISSIONS.filter((permission) => permission !== 'access:manage').sort(),
    )
  }
  // A stored device that holds it with names no build knows still reads as the owner's.
  assert.equal(tailnetDevicePrincipal(['terminal:control', 'machine:operate']).owner, true)
})

test('every route a device token opens is declared, and every set of scopes reaches exactly what it did', () => {
  assert.deepEqual(Object.keys(TAILNET_ROUTE_ACCESS).sort(), Object.keys(LEGACY_ROUTES).sort())
  for (const scopes of scopeSubsets()) {
    const principal = tailnetDevicePrincipal(scopes)
    for (const route of Object.keys(TAILNET_ROUTE_ACCESS) as TailnetDeviceRoute[])
      assert.equal(
        authorizeStudioAccess(principal, TAILNET_ROUTE_ACCESS[route]).ok,
        LEGACY_ROUTES[route](scopes),
        `${route} for [${scopes.join(', ')}]`,
      )
  }
})

test('an authenticated request names its route, and anything else is no route', () => {
  assert.equal(tailnetDeviceRouteOf('GET', TAILNET_IDENTITY_PATH), 'identity')
  assert.equal(tailnetDeviceRouteOf('POST', TAILNET_WS_TICKET_PATH), 'ws-ticket')
  assert.equal(tailnetDeviceRouteOf('POST', TAILNET_MCP_PATH), 'mcp')
  assert.equal(tailnetDeviceRouteOf('GET', TAILNET_MCP_PATH), null, 'the wrong verb is no route')
  // The conversation lane's routes went when every client moved to the Studio socket.
  for (const gone of ['upload', 'conversation-image', 'conversation-files', 'conversation-commands'])
    assert.equal(
      tailnetDeviceRouteOf('GET', `/tailnet/v1/${gone}`) ?? tailnetDeviceRouteOf('POST', `/tailnet/v1/${gone}`),
      null,
      gone,
    )
  assert.equal(tailnetDeviceRouteOf('GET', '/tailnet/v1/terminal'), null)
  assert.equal(tailnetDeviceRouteOf('GET', '/tailnet/v1/constructor'), null)
})

test('each upgrade path names its route, and every declared route is one some request resolves to', () => {
  assert.equal(tailnetUpgradeRouteOf(TAILNET_STREAM_PATH), 'stream')
  // The old lanes are gone. Chats and the change feed went to the Studio
  // socket, with `conversation.*` and `conversations.changed`, and the boards
  // went with the built-in Canvas.
  for (const gone of ['/tailnet/v1/canvas', '/tailnet/v1/conversation', '/tailnet/v1/events'])
    assert.equal(tailnetUpgradeRouteOf(gone), null, gone)
  assert.equal(tailnetUpgradeRouteOf(TAILNET_STUDIO_PATH), 'studio')
  assert.equal(tailnetUpgradeRouteOf(TAILNET_MCP_PATH), null)
  // A chat container that this desktop made is reached by its environment id. Its studio path
  // alone is served, and an SSH or WSL machine is refused when its ticket is asked for.
  assert.equal(tailnetUpgradeRouteOf('/tailnet/v1/environments/env-build-box/studio'), 'relay')
  assert.equal(tailnetUpgradeRouteOf('/tailnet/v1/environments/env-build-box/terminal'), null)
  assert.equal(tailnetUpgradeRouteOf('/tailnet/v1/environments/../studio'), null)
  assert.equal(tailnetUpgradeRouteOf('/tailnet/v1/environments/a/b/studio'), null)
  // No entry in the table goes unconsulted: each is what some request is judged by.
  const resolved = new Set<string>([
    ...[TAILNET_STREAM_PATH, TAILNET_STUDIO_PATH, '/tailnet/v1/environments/env-build-box/studio'].map((path) =>
      tailnetUpgradeRouteOf(path)!,
    ),
    tailnetDeviceRouteOf('GET', TAILNET_IDENTITY_PATH)!,
    tailnetDeviceRouteOf('POST', TAILNET_WS_TICKET_PATH)!,
    tailnetDeviceRouteOf('POST', TAILNET_MCP_PATH)!,
  ])
  assert.deepEqual([...resolved].sort(), Object.keys(TAILNET_ROUTE_ACCESS).sort())
})

test('every tool, local-only or served, is judged for every set of scopes as before', () => {
  const corpus = new Set<string>([
    ...Object.values(gatewayToolsList).flatMap((list) => list.map((tool) => tool.name)),
    // Names no registration holds today, across every family and prefix rule.
    'tailnet.mint_admin',
    'conversation.wait',
    'agent.launch',
    'terminal.write',
    'pull_request.merge',
    'local_server.kill',
    'extension.publish',
    'worktree.claim',
    'visual.render',
    'canvas.purge',
    'conversation.export',
    'widget_write',
    'module.something_new',
    '',
  ])
  let compared = 0
  for (const scopes of scopeSubsets()) {
    const principal = tailnetDevicePrincipal(scopes)
    for (const tool of corpus)
      for (const isMutation of [false, true]) {
        // The two extension reads were `module.list` and `module.status` when these rules were frozen.
        const was = RENAMED_TOOLS[tool] ?? tool
        const before = !legacyLocalOnly(was) && legacy(scopes, legacyRequiredScopeForTool(was, isMutation))
        const decision = authorizeStudioAccess(principal, tailnetToolAccess(tool, isMutation))
        assert.equal(decision.ok, before, `${tool} (${isMutation ? 'mutation' : 'read'}) [${scopes.join(', ')}]`)
        // A local-only tool is refused as one, whatever the grant.
        if (legacyLocalOnly(was)) assert.equal(!decision.ok && decision.reason, 'local_only')
        compared++
      }
  }
  assert.ok(compared > 16 * 2 * 100)
})

test('a device stored before permissions loads as it was and is judged by its scopes, without pairing again', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'tailnet-permissions-'))
  try {
    const seeded = prepareStudioDatabase(join(dir, STUDIO_DATABASE_FILENAME))
    const stored = {
      id: 'dev-1',
      name: 'android-phone',
      tokenHash: 'stored-hash',
      createdAt: '2026-09-01T00:00:00.000Z',
      // A scope retired with the terminals, beside one that still means something.
      scopes: ['terminal:control', 'conversation:operate'],
    }
    seeded.run('INSERT INTO devices (id, position, body) VALUES (?, 0, ?)', [stored.id, JSON.stringify(stored)])
    seeded.close()
    const store = createTailnetDeviceStore({ database: testDatabaseAt(dir) })
    const [device] = store.listDevices()
    assert.deepEqual(device.scopes, ['conversation:operate'])
    const principal = tailnetDevicePrincipal(device.scopes)
    assert.deepEqual([...principal.permissions].sort(), [
      'conversation:operate',
      'conversation:read',
      'extension:operate',
      'extension:read',
    ])
    assert.equal(authorizeStudioAccess(principal, tailnetToolAccess('workspace.list', false)).ok, false)
    assert.equal(authorizeStudioAccess(principal, tailnetToolAccess('terminal.read', false)).ok, false)
  } finally {
    await removeTestFolder(dir)
  }
})
