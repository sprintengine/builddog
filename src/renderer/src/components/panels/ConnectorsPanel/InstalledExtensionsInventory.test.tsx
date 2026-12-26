import assert from 'node:assert/strict'

import { JSDOM } from 'jsdom'
import { test, vi } from 'vitest'
import { terminalsDouble } from '../../../studio/terminals.double'
import { adoptExtensionsDouble } from '../../../studio/extensions.double'

// What the window's Studio is extended with: answered from this test's own stand-in for the window.
vi.mock('../../../studio/extensions', () => import('../../../studio/extensions.double'))
adoptExtensionsDouble(() => (window as unknown as { api?: object }).api)
vi.mock('../../../studio/agentSkills', () => import('../../../studio/agentSkills.double'))

vi.mock('../../../studio/terminals', () => import('../../../studio/terminals.double'))

test('the installed inventory', async () => {
  // The Installed tabs, driven in a DOM against a stubbed window.api: each lists
  // its own primitive, the agent CLI list feeds skill invocations and never
  // becomes rows, and a source-installed server says where it came from.

  const dom = new JSDOM('<!doctype html><html><body></body></html>', {
    url: 'http://localhost',
    pretendToBeVisual: true,
  })
  const anyGlobal = globalThis as unknown as Record<string, unknown>
  const domWindow = dom.window as unknown as Record<string, unknown>
  anyGlobal.window = domWindow
  anyGlobal.document = dom.window.document
  anyGlobal.navigator = dom.window.navigator
  anyGlobal.HTMLElement = dom.window.HTMLElement
  anyGlobal.HTMLInputElement = dom.window.HTMLInputElement
  anyGlobal.HTMLButtonElement = dom.window.HTMLButtonElement
  anyGlobal.Node = dom.window.Node
  anyGlobal.CustomEvent = dom.window.CustomEvent
  anyGlobal.MouseEvent = dom.window.MouseEvent
  anyGlobal.KeyboardEvent = dom.window.KeyboardEvent
  anyGlobal.getComputedStyle = dom.window.getComputedStyle
  anyGlobal.localStorage = dom.window.localStorage
  anyGlobal.IS_REACT_ACT_ENVIRONMENT = true
  dom.window.matchMedia = ((query: string) => ({
    matches: false,
    media: query,
    addEventListener: () => {},
    removeEventListener: () => {},
    addListener: () => {},
    removeListener: () => {},
  })) as unknown as typeof dom.window.matchMedia
  class NoopResizeObserver {
    observe(): void {}
    unobserve(): void {}
    disconnect(): void {}
  }
  anyGlobal.ResizeObserver = NoopResizeObserver
  dom.window.ResizeObserver = NoopResizeObserver as unknown as typeof dom.window.ResizeObserver

  terminalsDouble.listTerminals = async () => []
  const api: Record<string, unknown> = {
    platform: 'darwin',
    listThirdPartyModules: async () => ({ modules: [], rejected: [] }),
    pluginsList: async () => ({
      ok: true,
      plugins: [
        { id: 'claude-code', displayName: 'Claude Code', source: 'bundled' },
        { id: 'cursor', displayName: 'Cursor', source: 'bundled' },
      ],
    }),
    workspaceSkillsList: async () => ({
      ok: true,
      skills: [
        {
          id: 'release-runbook',
          name: 'Release runbook',
          description: 'Ship a release',
          source: 'builtin',
          installState: 'installed',
        },
      ],
    }),
  }
  domWindow.api = new Proxy(api, {
    get: (target, prop: string) =>
      prop in target
        ? target[prop]
        : prop.startsWith('on')
          ? () => () => {}
          : async () => ({ ok: false, message: 'not stubbed' }),
  })

  async function main(): Promise<void> {
    const React = await import('react')
    const { act } = React
    const { createRoot } = await import('react-dom/client')
    const { InstalledExtensionsInventory } = await import('./InstalledExtensionsInventory')

    const host = dom.window.document.createElement('div')
    dom.window.document.body.append(host)
    const root = createRoot(host)
    await act(async () => {
      root.render(
        React.createElement(InstalledExtensionsInventory, {
          mcpServers: [],
          moduleOverrides: {},
          workspaceRoot: '/repo',
          kind: 'skill',
          sourceGrouping: { sources: [], records: [] },
          paging: { noun: 'skill' },
        }),
      )
    })
    for (let i = 0; i < 6; i += 1) {
      await act(async () => {
        await Promise.resolve()
      })
    }

    const text = host.textContent ?? ''
    assert.match(text, /Release runbook/)
    // An installed skill wears the skill mark, as on every other surface, not a monogram.
    assert.equal(host.querySelectorAll('[data-skill-glyph]').length, 1, 'the skill row wears its glyph')
    assert.doesNotMatch(
      text,
      /Claude Code|Cursor/,
      'agent CLIs are listed in Settings › Agents, not in the installed inventory',
    )
    root.unmount()

    await sourceOwnedServersNameTheirSourceAndSayWhenTheyLeaveIt()
  }

  /**
   * The Installed tab, source-grouped: a server a source installed sits under
   * that source's heading, and one the source has stopped declaring keeps its row
   * — still listed, still enabled — and says so.
   */
  async function sourceOwnedServersNameTheirSourceAndSayWhenTheyLeaveIt(): Promise<void> {
    const React = await import('react')
    const { act } = React
    const { createRoot } = await import('react-dom/client')
    const { InstalledExtensionsInventory } = await import('./InstalledExtensionsInventory')

    const ref = { sourceId: 'github:acme/plugins', itemId: 'context7', commitSha: 'b81f77a' }
    const mcpServers = [
      {
        id: 'context7',
        name: 'Context7',
        transport: 'stdio',
        command: 'npx',
        args: ['-y', '@upstash/context7-mcp'],
        enabled: true,
        clients: ['claude-code'],
        scope: 'workspace',
        source: 'source',
        sourceRef: ref,
        riskLevel: 'local-command',
      },
      {
        id: 'departed',
        name: 'Departed',
        transport: 'stdio',
        command: 'node',
        args: ['server.js'],
        enabled: true,
        clients: ['claude-code'],
        scope: 'workspace',
        source: 'source',
        sourceRef: { ...ref, itemId: 'departed', missing: true },
        riskLevel: 'local-command',
      },
      {
        id: 'typed-by-hand',
        name: 'Typed by hand',
        transport: 'stdio',
        command: 'node',
        args: ['mine.js'],
        enabled: true,
        clients: ['claude-code'],
        scope: 'workspace',
        source: 'custom',
        riskLevel: 'local-command',
      },
    ]
    const sources = [
      {
        id: 'github:acme/plugins',
        kind: 'github',
        name: 'acme/plugins',
        repo: 'acme/plugins',
        monogram: 'AP',
        blurb: '',
        commitSha: 'b81f77a',
        scannedAt: '',
      },
    ]

    const host = dom.window.document.createElement('div')
    dom.window.document.body.append(host)
    const root = createRoot(host)
    const { ConfirmActionHost } = await import('../../actions/confirmAction')
    const removed: string[] = []
    await act(async () => {
      root.render(
        React.createElement(
          React.Fragment,
          null,
          React.createElement(ConfirmActionHost),
          React.createElement(InstalledExtensionsInventory, {
            onRemoveMcpServer: (id: string) => removed.push(id),
            mcpServers: mcpServers as never,
            moduleOverrides: {},
            workspaceRoot: '/repo',
            kind: 'mcp',
            sourceGrouping: { sources, records: [] } as never,
            paging: { noun: 'MCP server' },
          }),
        ),
      )
    })
    for (let i = 0; i < 6; i += 1) {
      await act(async () => {
        await Promise.resolve()
      })
    }

    const text = host.textContent ?? ''
    assert.match(text, /acme\/plugins/, 'a source-installed server is listed under the source it came from')
    assert.match(text, /Added on this machine/, 'and a hand-typed one keeps its own provenance heading')
    // On the state line, beside the state it is still in — not as a second chip:
    // the name column is narrow, and a chip there pushes the server's own name
    // out of the row and clips itself.
    assert.match(text, /Active · No longer in source/, 'a server its source dropped says so on its state line')
    assert.match(text, /Departed/, 'and is still listed rather than deleted')
    assert.equal((text.match(/No longer in source/g) ?? []).length, 1, 'only the server that actually left says it')
    // The state is on the row that lost its source, not on the group.
    const rows = [...host.querySelectorAll('*')].filter((node) =>
      (node.textContent ?? '').includes('No longer in source'),
    )
    assert.ok(rows.length > 0)

    const pressButton = (name: string) =>
      act(async () => {
        const button = [...dom.window.document.querySelectorAll('button')].find(
          (each) => (each.getAttribute('aria-label') ?? each.textContent) === name,
        )
        button!.click()
      })
    await pressButton('Remove Typed by hand')
    assert.match(dom.window.document.body.textContent ?? '', /Remove Typed by hand\?/)
    assert.deepEqual(removed, [], 'a server is removed only after a yes')
    await pressButton('Remove')
    assert.deepEqual(removed, ['typed-by-hand'])
    root.unmount()
    console.log('ok - installed MCP servers name their source, and one that left it says so')
  }

  const suiteRun = main().then(
    () => undefined,
    (error) => {
      console.error(error)
      process.exit(1)
    },
  )

  await suiteRun
})
