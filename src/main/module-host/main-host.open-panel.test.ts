import assert from 'node:assert/strict'

import { test, vi } from 'vitest'

import {
  createPanelOpenBudgets,
  PANEL_OPEN_ARGS_MAX_BYTES,
  PANEL_OPEN_RATE_LIMIT,
  type PanelOpenBudgets,
} from '../../../packages/extension-sdk/src/panels'
import { studioGrantPrincipal } from '../../../packages/studio-protocol/src/permissions'
import type { CapabilityManifest } from '../../shared/modules/manifest'
import { ownerInvoker, runAsInvoker, type ExtensionInvoker } from './extension-invocation'
import { createMainKernel, type ExtensionPanelOpenAnswer, type ExtensionPanelOpenOrder } from './main-host'

// An extension's `studio.openPanel`: the kernel stamps the extension's own id
// on it, checks its shape and size, keeps each extension to its budget, and
// hands it on to the windows (`openExtensionPanel`).

const notes: CapabilityManifest = {
  id: 'local.notes',
  displayName: 'Notes',
  version: '1.0.0',
  defaultEnabled: true,
  source: 'third-party',
  permissions: [],
}

function setup(
  options: {
    answer?: ExtensionPanelOpenAnswer
    wired?: boolean
    approved?: () => boolean
    budgets?: (now: () => number) => PanelOpenBudgets
  } = {},
) {
  let clock = 0
  const orders: ExtensionPanelOpenOrder[] = []
  const kernel = createMainKernel({
    now: () => clock,
    resolveModuleManifest: (id) => (id === notes.id ? notes : undefined),
    isModulePresent: (id) => id === notes.id,
    resolveExtensionGrant: () => (options.approved?.() === false ? null : []),
    ...(options.budgets ? { panelOpenBudgets: options.budgets(() => clock) } : {}),
    ...(options.wired === false
      ? {}
      : {
          openExtensionPanel: async (order: ExtensionPanelOpenOrder) => {
            orders.push(order)
            return options.answer ?? { ok: true, revealed: true, panel: order.panel ?? 'board' }
          },
        }),
  })
  return {
    host: kernel.hostFor(notes.id),
    orders,
    advance: (ms: number) => {
      clock += ms
    },
  }
}

test('the extension’s own id is stamped on the request, and the answer says whether it is on screen', async () => {
  const { host, orders } = setup()
  assert.deepEqual(await host.openPanel({ panel: 'board', workspaceId: 'ws-1', args: { card: 'c-7' } }), {
    revealed: true,
  })
  assert.deepEqual(await host.openPanel(), { revealed: true })
  // The extension's own work (no tool call, no window's call): behind.
  assert.deepEqual(orders, [
    { moduleId: 'local.notes', panel: 'board', workspaceId: 'ws-1', args: { card: 'c-7' }, background: true },
    { moduleId: 'local.notes', background: true },
  ])
  assert.equal(host.supports('open-panel'), true)
})

test('a request that names another extension, or is not JSON, or is too large, is invalid_params', async () => {
  const { host, orders } = setup()
  const refused = async (request: unknown, pattern: RegExp) => {
    await assert.rejects(
      host.openPanel(request as never),
      (error: Error & { code?: string }) => error.code === 'invalid_params' && pattern.test(error.message),
    )
  }
  await refused({ moduleId: 'local.other', panel: 'board' }, /takes no "moduleId"/u)
  await refused({ panel: '' }, /"panel" is a non-empty string/u)
  await refused({ args: { at: new Date(0) } }, /args\.at is a Date/u)
  await refused({ args: 'x'.repeat(PANEL_OPEN_ARGS_MAX_BYTES) }, /at most 8192/u)
  await refused('board', /takes \{ panel\?/u)
  assert.equal(orders.length, 0)
})

test('each extension opens at most its budget, and then one more each refill', async () => {
  const { host, orders, advance } = setup()
  for (let index = 0; index < PANEL_OPEN_RATE_LIMIT.burst; index += 1) await host.openPanel({ args: index })
  await assert.rejects(
    host.openPanel({ args: 'one too many' }),
    (error: Error & { code?: string; retryAfterMs?: number }) =>
      error.code === 'rate_limited' && error.retryAfterMs === PANEL_OPEN_RATE_LIMIT.refillMs,
  )
  advance(PANEL_OPEN_RATE_LIMIT.refillMs)
  await host.openPanel({ args: 'after the wait' })
  await assert.rejects(host.openPanel(), (error: Error & { code?: string }) => error.code === 'rate_limited')
  assert.equal(orders.length, PANEL_OPEN_RATE_LIMIT.burst + 1)
})

test('a caller bound to a workspace opens the panel there, and may not name another', async () => {
  const { host, orders } = setup()
  const agent: ExtensionInvoker = { ...ownerInvoker(null, 'the agent'), workspaceId: 'ws-agent', fromToolCall: true }
  await runAsInvoker(agent, () => host.openPanel({ args: 1 }))
  await runAsInvoker(agent, () => host.openPanel({ workspaceId: 'ws-agent' }))
  await assert.rejects(
    runAsInvoker(agent, () => host.openPanel({ workspaceId: 'ws-other' })),
    (error: Error & { code?: string }) => error.code === 'forbidden',
  )
  assert.deepEqual(orders, [
    { moduleId: 'local.notes', args: 1, workspaceId: 'ws-agent' },
    { moduleId: 'local.notes', workspaceId: 'ws-agent' },
  ])
})

test('only an agent’s tool call or a window’s call may bring the panel to the front', async () => {
  const { host, orders } = setup()
  await runAsInvoker({ ...ownerInvoker(null, 'the agent'), fromToolCall: true }, () => host.openPanel({}))
  await runAsInvoker({ ...ownerInvoker(), connectionId: 'window-a' }, () => host.openPanel({}))
  await runAsInvoker(ownerInvoker(null, 'its own work'), () => host.openPanel({}))
  assert.deepEqual(
    orders.map((order) => order.background ?? false),
    [false, false, true],
  )
  // Only the window's call is the person asking.
  assert.deepEqual(
    orders.map((order) => order.personAsked ?? false),
    [false, true, false],
  )
})

test('an open is spent before its argument is looked into, from a budget the host may share', async () => {
  let shared: PanelOpenBudgets | null = null
  const { host, orders } = setup({ budgets: (now) => (shared = createPanelOpenBudgets(now)) })
  // The app's extension.open spent one of this extension's opens.
  assert.equal(shared!.take('local.notes').ok, true)
  for (let index = 1; index < PANEL_OPEN_RATE_LIMIT.burst; index += 1)
    await assert.rejects(
      host.openPanel({ args: 'x'.repeat(PANEL_OPEN_ARGS_MAX_BYTES) }),
      (error: Error & { code?: string }) => error.code === 'invalid_params',
    )
  await assert.rejects(host.openPanel({ args: 1 }), (error: Error & { code?: string }) => error.code === 'rate_limited')
  assert.equal(orders.length, 0)
})

test('for a client that is not the owner, nothing opens; the owner’s browser tab and an agent on any preset open it', async () => {
  const { host, orders } = setup()
  const device: ExtensionInvoker = {
    principal: studioGrantPrincipal({ owner: false, scopes: ['extensions:read'] }),
    permissionCeiling: 'manual',
    label: 'the device "build-box"',
  }
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
  try {
    assert.deepEqual(await runAsInvoker(device, () => host.openPanel({ args: 1 })), { revealed: false })
    // The log says why nothing opened, naming who the call was held to.
    const lines = warn.mock.calls.map((call) => String(call[0]))
    assert.match(lines[0] ?? '', /local\.notes openPanel opened nothing: the device "build-box" is not the person/u)
  } finally {
    warn.mockRestore()
  }
  assert.equal(orders.length, 0)
  // Rights come from the grant, not from the kind of client: the owner's tab is the owner.
  const tab: ExtensionInvoker = { ...ownerInvoker(null, 'your browser'), connectionId: 'tab-1' }
  assert.deepEqual(await runAsInvoker(tab, () => host.openPanel({ args: 1 })), { revealed: true })
  const agent: ExtensionInvoker = { ...ownerInvoker('manual', 'the agent'), fromToolCall: true }
  assert.deepEqual(await runAsInvoker(agent, () => host.openPanel({ args: { card: 'c-7' } })), { revealed: true })
  assert.deepEqual(orders, [
    { moduleId: 'local.notes', args: 1, personAsked: true },
    { moduleId: 'local.notes', args: { card: 'c-7' } },
  ])
})

test('a refusal from the windows’ side is thrown with its code', async () => {
  const { host } = setup({ answer: { ok: false, code: 'approval_required', message: 'waits for approval' } })
  await assert.rejects(host.openPanel({}), (error: Error & { code?: string }) => error.code === 'approval_required')
})

test('with no window wired, it opens nothing and says so, and supports() says false', async () => {
  const { host } = setup({ wired: false })
  assert.deepEqual(await host.openPanel({ args: 1 }), { revealed: false })
  assert.equal(host.supports('open-panel'), false)
})

test('an extension no longer approved is refused before anything is asked of a window', async () => {
  let approved = true
  const { host, orders } = setup({ approved: () => approved })
  approved = false
  await assert.rejects(host.openPanel({}), (error: Error & { code?: string }) => error.code === 'approval_required')
  assert.equal(orders.length, 0)
})

test('whoever set it off must be able to read the extension’s surfaces', async () => {
  const { host, orders } = setup()
  const noExtensions: ExtensionInvoker = {
    principal: studioGrantPrincipal({ owner: false, scopes: ['workspaces:read'] }),
    permissionCeiling: 'bypass',
    label: 'the device "build-box"',
  }
  await assert.rejects(
    runAsInvoker(noExtensions, () => host.openPanel({})),
    (error: Error & { code?: string }) => error.code === 'not_permitted',
  )
  // An agent on this machine, on any preset, may: the argument is data the panel reads.
  assert.deepEqual(await runAsInvoker(ownerInvoker('manual', 'the agent'), () => host.openPanel({})), {
    revealed: true,
  })
  assert.equal(orders.length, 1)
})
