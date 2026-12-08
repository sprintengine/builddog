import {
  createPanelOpenBudgets,
  PANEL_OPEN_RATE_LIMIT,
  type PanelOpenBudgets,
} from '../../../packages/extension-sdk/src/panels'
import assert from 'node:assert/strict'

import { test } from 'vitest'

import type { ExtensionOpenRequest, ExtensionOpenOutcome } from '../../shared/extension-open'
import type { McpConnectionContext, McpToolResult } from '../../shared/modules/mcp-tools'
import type { ModuleLifecycle } from '../modules/module-lifecycle'
import { createExtensionInstallTools, EXTENSION_INSTALL_TOOL_NAMES } from './extension-install-tools'

// Installing, updating and opening from outside the window: each source form
// reaches the install path Settings takes, refusals keep their codes, nothing
// approves, a capped agent's install waits for the person as anyone's does,
// a paired device is refused, and with no window `open` says so.

type Seen = {
  installKey: string[]
  installFrom: unknown[]
  /** What each install was told of who is looking: nobody, from here. */
  options: unknown[]
  updateNow: Array<string | undefined>
  askReview: string[]
  approve: number
  opened: ExtensionOpenRequest[]
}

const pending = { state: 'pending', fingerprint: 'sha256-x' } as const

function view(over: Record<string, unknown> = {}) {
  return {
    manifest: { id: 'acme.notes' },
    approval: { state: 'approved', fingerprint: 'sha256-x' },
    extension: {
      contributes: {
        panels: [
          { id: 'main', title: 'Notes' },
          { id: 'side', title: 'Side' },
        ],
        customEditors: [{ id: 'board', title: 'Board', extensions: ['.board'] }],
      },
    },
    ...over,
  }
}

function tools(
  options: {
    answer?: Record<string, unknown>
    module?: Record<string, unknown>
    enabled?: boolean
    open?: (request: ExtensionOpenRequest) => Promise<ExtensionOpenOutcome>
    panelOpenBudgets?: PanelOpenBudgets
  } = {},
) {
  const seen: Seen = {
    installKey: [],
    installFrom: [],
    options: [],
    updateNow: [],
    askReview: [],
    approve: 0,
    opened: [],
  }
  const answer = options.answer ?? { ok: true, moduleId: 'acme.notes', approval: pending, strippedLinks: [] }
  const lifecycle = {
    catalogue: {
      installKey: async (key: string, options: unknown) => {
        seen.installKey.push(key)
        seen.options.push(options)
        return { ...answer, catalogue: 'community' }
      },
      installFrom: async (from: unknown, options: unknown) => {
        seen.installFrom.push(from)
        seen.options.push(options)
        return answer
      },
      updateNow: async (key?: string) => {
        seen.updateNow.push(key)
        return [{ key: key ?? 'acme.notes', from: '1.0.0', status: 'up_to_date' }]
      },
    },
    askReview: (key: string) => seen.askReview.push(key),
    approve: async () => {
      seen.approve += 1
      return { ok: true }
    },
    installed: async () => ({ modules: [view(options.module)], rejected: [] }),
    list: () => [{ id: 'acme.notes', enabled: options.enabled ?? true }],
  } as unknown as ModuleLifecycle
  const open =
    options.open ??
    (async (request: ExtensionOpenRequest): Promise<ExtensionOpenOutcome> => {
      seen.opened.push(request)
      return { ok: true, workspaceId: request.workspaceId ?? 'ws-1', revealed: true }
    })
  const registrations = createExtensionInstallTools({
    backend: () => ({ lifecycle: () => lifecycle }),
    openInWindow: async (request) => {
      if (!options.open) return open(request)
      seen.opened.push(request)
      return open(request)
    },
    ...(options.panelOpenBudgets ? { panelOpenBudgets: options.panelOpenBudgets } : {}),
  })
  return { seen, tool: (name: string) => registrations.find((tool) => tool.name === name)! }
}

const local: McpConnectionContext = { metadata: { kind: 'external-local' } }
const agent: McpConnectionContext = {
  metadata: { kind: 'studio-agent', agentId: 'a', workspaceId: 'w', verified: true },
}
const device: McpConnectionContext = { metadata: { kind: 'remote-tailnet', deviceId: 'd', verified: true } }
const codeOf = (result: McpToolResult) => (result.structuredContent as { error?: { code: string } }).error?.code

test('the three tools, by name; a paired device is refused each', async () => {
  const { tool } = tools()
  for (const name of EXTENSION_INSTALL_TOOL_NAMES) {
    const answer = await tool(name).handler({ source: 'acme.notes', moduleId: 'acme.notes', all: false }, device)
    assert.equal(codeOf(answer), 'not_permitted', name)
  }
})

test('each source form reaches the install path Settings takes', async () => {
  const { seen, tool } = tools()
  const install = tool('extension.install')
  await install.handler({ source: 'acme.notes' }, local)
  await install.handler({ source: 'acme/notes@v1' }, local)
  await install.handler({ source: 'https://git.example.com/acme/notes.git#main' }, local)
  await install.handler({ source: 'https://github.com/acme/tools/tree/main/notes' }, local)
  assert.deepEqual(seen.installKey, ['acme.notes'])
  assert.deepEqual(seen.installFrom, [
    { git: 'https://github.com/acme/notes.git', ref: 'v1' },
    { git: 'https://git.example.com/acme/notes.git', ref: 'main' },
    { git: 'https://github.com/acme/tools.git', ref: 'main', path: 'notes', tree: 'main/notes' },
  ])
  // Nobody is looking at what installs from here: it never replaces an installed extension.
  assert.deepEqual(seen.options, Array(4).fill({ unattended: true }))
  assert.equal(codeOf(await install.handler({ source: 'notes' }, local)), 'invalid_arguments')
  // A pull request's ref never reaches the install path.
  assert.equal(codeOf(await install.handler({ source: 'acme/notes@refs/pull/42/head' }, local)), 'invalid_arguments')
  assert.equal(seen.installFrom.length, 3)
})

test('ref and catalogue reach the install path; a repository’s answer says which ref it took', async () => {
  const { seen, tool } = tools({
    answer: { ok: true, moduleId: 'acme.notes', approval: pending, strippedLinks: [], ref: 'refs/tags/v1.4.0' },
  })
  const install = tool('extension.install')
  const answer = await install.handler({ source: 'https://github.com/acme/notes/releases/tag/v1.4.0' }, local)
  assert.equal((answer.structuredContent as { ref?: string }).ref, 'refs/tags/v1.4.0')
  await install.handler({ source: 'acme/notes', ref: 'v2.0.0' }, local)
  await install.handler({ source: 'https://github.com/acme/tools/tree/feature/x/notes' }, local)
  await install.handler({ source: 'acme.notes', catalogue: 'community' }, local)
  assert.deepEqual(seen.installFrom, [
    { git: 'https://github.com/acme/notes.git', ref: 'refs/tags/v1.4.0' },
    { git: 'https://github.com/acme/notes.git', ref: 'v2.0.0' },
    { git: 'https://github.com/acme/tools.git', ref: 'feature', path: 'x/notes', tree: 'feature/x/notes' },
  ])
  assert.deepEqual(seen.options.at(-1), { unattended: true, catalogue: 'community' })
  assert.equal(codeOf(await install.handler({ source: 'acme.notes', ref: 'v1' }, local)), 'invalid_arguments')
})

test('a key more than one catalogue lists is refused with the choices', async () => {
  const { tool } = tools({
    answer: {
      ok: false,
      code: 'catalogue_ambiguous',
      message: 'More than one.',
      catalogues: ['official', 'community'],
    },
  })
  const answer = await tool('extension.install').handler({ source: 'acme.notes' }, local)
  assert.equal(codeOf(answer), 'catalogue_ambiguous')
  assert.deepEqual((answer.structuredContent as { error: { data: { catalogues: string[] } } }).error.data.catalogues, [
    'official',
    'community',
  ])
})

test('an install over an installed extension is refused, naming the update', async () => {
  const { tool } = tools({
    answer: { ok: false, code: 'already_installed', message: 'acme.notes is already installed. Update it.' },
  })
  const answer = await tool('extension.install').handler({ source: 'acme.notes' }, local)
  assert.equal(codeOf(answer), 'already_installed')
})

test('an install that runs code waits for the person, whose window asks; nothing here approves, for an agent either', async () => {
  const { seen, tool } = tools()
  const install = tool('extension.install')
  for (const caller of [local, agent]) {
    const answer = await install.handler({ source: 'acme.notes' }, caller)
    assert.notEqual(answer.isError, true)
    assert.deepEqual((answer.structuredContent as { approval: unknown }).approval, pending)
  }
  assert.deepEqual(seen.askReview, ['acme.notes', 'acme.notes'])
  assert.equal(codeOf(await install.handler({ source: 'acme.notes', approve: 'sha256-x' }, local)), 'invalid_arguments')
  assert.equal(seen.approve, 0)
})

test('what is ready at once asks nobody', async () => {
  const { seen, tool } = tools({
    answer: { ok: true, moduleId: 'acme.notes', approval: { state: 'not-needed' }, strippedLinks: [] },
  })
  await tool('extension.install').handler({ source: 'acme.notes' }, local)
  assert.deepEqual(seen.askReview, [])
})

test('a refusal keeps its code', async () => {
  for (const code of ['killed', 'release_lock_mismatch', 'owner_mismatch']) {
    const { tool } = tools({ answer: { ok: false, code, message: code } })
    assert.equal(codeOf(await tool('extension.install').handler({ source: 'acme.notes' }, local)), code)
  }
  const { tool } = tools({ answer: { ok: false, message: 'no' } })
  assert.equal(codeOf(await tool('extension.install').handler({ source: 'acme.notes' }, local)), 'install_failed')
})

test('update names one extension or all of them', async () => {
  const { seen, tool } = tools()
  const update = tool('extension.update')
  assert.notEqual((await update.handler({ all: true }, local)).isError, true)
  assert.notEqual((await update.handler({ moduleId: 'acme.notes' }, local)).isError, true)
  assert.deepEqual(seen.updateNow, [undefined, 'acme.notes'])
  assert.equal(codeOf(await update.handler({}, local)), 'invalid_arguments')
  assert.equal(codeOf(await update.handler({ moduleId: 'acme.notes', all: true }, local)), 'invalid_arguments')
})

test('open shows a panel, the first by default, or a file in the editor that takes it', async () => {
  const { seen, tool } = tools()
  const open = tool('extension.open')
  assert.notEqual((await open.handler({ moduleId: 'acme.notes' }, local)).isError, true)
  assert.notEqual((await open.handler({ moduleId: 'acme.notes', panel: 'side' }, local)).isError, true)
  assert.notEqual(
    (await open.handler({ moduleId: 'acme.notes', editor: '/Users/dev/plan.board' }, local)).isError,
    true,
  )
  assert.deepEqual(seen.opened, [
    { moduleId: 'acme.notes', panel: 'main', title: 'Notes' },
    { moduleId: 'acme.notes', panel: 'side', title: 'Side' },
    { moduleId: 'acme.notes', file: '/Users/dev/plan.board', editor: 'board', title: 'Board' },
  ])
  assert.equal(codeOf(await open.handler({ moduleId: 'acme.notes', panel: 'nope' }, local)), 'not_found')
  assert.equal(codeOf(await open.handler({ moduleId: 'acme.notes', editor: '/Users/dev/a.txt' }, local)), 'not_found')
  assert.equal(codeOf(await open.handler({ moduleId: 'acme.notes', editor: 'plan.board' }, local)), 'invalid_arguments')
})

test('open refuses with no window, no workspace, and what does not run', async () => {
  const none = createExtensionInstallTools({
    backend: () => ({
      lifecycle: () =>
        ({
          installed: async () => ({ modules: [view()], rejected: [] }),
          list: () => [],
        }) as unknown as ModuleLifecycle,
    }),
  }).find((tool) => tool.name === 'extension.open')!
  assert.equal(codeOf(await none.handler({ moduleId: 'acme.notes' }, local)), 'no_window')
  const noWorkspace = tools({
    open: async () => ({ ok: false, code: 'no_workspace', message: 'No window shows a workspace.' }),
  })
  assert.equal(
    codeOf(await noWorkspace.tool('extension.open').handler({ moduleId: 'acme.notes' }, local)),
    'no_workspace',
  )
  const waiting = tools({ module: { approval: pending } })
  assert.equal(
    codeOf(await waiting.tool('extension.open').handler({ moduleId: 'acme.notes' }, local)),
    'approval_required',
  )
  assert.deepEqual(waiting.seen.opened, [])
  const off = tools({ enabled: false })
  assert.equal(
    codeOf(await off.tool('extension.open').handler({ moduleId: 'acme.notes' }, local)),
    'extension_unavailable',
  )
  const killed = tools({ module: { killed: { reason: 'bad' } } })
  assert.equal(
    codeOf(await killed.tool('extension.open').handler({ moduleId: 'acme.notes' }, local)),
    'extension_unavailable',
  )
})

const structured = (result: McpToolResult) => result.structuredContent as Record<string, unknown>

test('an agent’s open lands in its own workspace, with the argument handed to the panel', async () => {
  const { seen, tool } = tools()
  const open = tool('extension.open')
  const result = await open.handler({ moduleId: 'acme.notes', panel: 'side', args: { note: 'n-4' } }, agent)
  assert.notEqual(result.isError, true)
  assert.deepEqual(seen.opened, [
    { moduleId: 'acme.notes', panel: 'side', title: 'Side', workspaceId: 'w', args: { note: 'n-4' } },
  ])
  assert.equal(structured(result).workspaceId, 'w')
  assert.equal(structured(result).revealed, true)
  // A connection bound to a workspace opens in no other.
  assert.equal(codeOf(await open.handler({ moduleId: 'acme.notes', workspaceId: 'w-2' }, agent)), 'forbidden')
  assert.notEqual((await open.handler({ moduleId: 'acme.notes', workspaceId: 'w' }, agent)).isError, true)
  // One bound to none names the workspace itself; with none, it opens where a window is, as before.
  await open.handler({ moduleId: 'acme.notes', workspaceId: 'w-3' }, local)
  assert.equal(seen.opened.at(-1)?.workspaceId, 'w-3')
  await open.handler({ moduleId: 'acme.notes' }, local)
  assert.equal(seen.opened.at(-1)?.workspaceId, undefined)
})

test('an argument that is too large, not JSON, or meant for an editor is refused before a window is asked', async () => {
  const { seen, tool } = tools()
  const open = tool('extension.open')
  assert.equal(
    codeOf(await open.handler({ moduleId: 'acme.notes', args: 'x'.repeat(9000) }, agent)),
    'invalid_arguments',
  )
  assert.equal(
    codeOf(await open.handler({ moduleId: 'acme.notes', editor: '/Users/dev/plan.board', args: 1 }, agent)),
    'invalid_arguments',
  )
  assert.deepEqual(seen.opened, [])
})

test('no window showing the agent’s workspace is not a failure: it was not revealed, or it waits in a pane', async () => {
  const nowhere = tools({ open: async () => ({ ok: false, code: 'no_workspace', message: 'not held' }) })
  const notShown = await nowhere.tool('extension.open').handler({ moduleId: 'acme.notes' }, agent)
  assert.notEqual(notShown.isError, true)
  assert.equal(structured(notShown).revealed, false)
  assert.match(String(structured(notShown).note), /cannot be shown in a window on another machine/u)
  assert.match(String(structured(notShown).note), /Nothing was opened/u)
  // A workspace that is hidden from the rail is not shown either, so the note does not say that no window holds it.
  assert.match(String(structured(notShown).note), /can show this workspace now/u)

  const waiting = tools({ open: async (request) => ({ ok: true, workspaceId: request.workspaceId!, revealed: false }) })
  const held = await waiting.tool('extension.open').handler({ moduleId: 'acme.notes' }, agent)
  assert.equal(structured(held).revealed, false)
  assert.match(String(structured(held).note), /not in front of the person now/u)
  assert.match(String(structured(held).note), /another machine cannot show it/u)

  // A window that shows the workspace but lacks the panel is still an error.
  const missing = tools({ open: async () => ({ ok: false, code: 'not_found', message: 'not loaded here' }) })
  assert.equal(codeOf(await missing.tool('extension.open').handler({ moduleId: 'acme.notes' }, agent)), 'not_found')
})

test('extension.open keeps a budget for each caller and extension, apart from the extension’s own, spent before its argument is looked into', async () => {
  let clock = 0
  const budgets = createPanelOpenBudgets(() => clock)
  const { tool, seen } = tools({ panelOpenBudgets: budgets })
  const open = tool('extension.open')
  // An argument too large is refused, and still costs an open.
  assert.equal(
    codeOf(await open.handler({ moduleId: 'acme.notes', args: 'x'.repeat(9000) }, agent)),
    'invalid_arguments',
  )
  for (let index = 1; index < PANEL_OPEN_RATE_LIMIT.burst; index += 1)
    assert.notEqual((await open.handler({ moduleId: 'acme.notes' }, agent)).isError, true)
  assert.equal(codeOf(await open.handler({ moduleId: 'acme.notes' }, agent)), 'rate_limited')
  // Another agent has a budget of its own, and the extension's own openPanel keeps all of its.
  const other: McpConnectionContext = { metadata: { ...agent.metadata, agentId: 'b' } }
  assert.notEqual((await open.handler({ moduleId: 'acme.notes' }, other)).isError, true)
  assert.equal(budgets.take('acme.notes').ok, true)
  // A file in its custom editor is not a panel, and spends nothing.
  assert.notEqual(
    (await open.handler({ moduleId: 'acme.notes', editor: '/Users/dev/plan.board' }, agent)).isError,
    true,
  )
  clock += PANEL_OPEN_RATE_LIMIT.refillMs
  assert.notEqual((await open.handler({ moduleId: 'acme.notes' }, agent)).isError, true)
  assert.equal(seen.opened.filter((request) => request.panel).length, PANEL_OPEN_RATE_LIMIT.burst + 1)
})
