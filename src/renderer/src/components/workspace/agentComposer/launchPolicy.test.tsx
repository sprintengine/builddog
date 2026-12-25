// @vitest-environment jsdom
import React, { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'

import { bundledPermissionModes } from '../../../../../../tests/permission-modes'
import type { ManagedPolicy } from '../../../../../shared/policy/policy-schema'
import type { WindowManagedPolicy } from '../../../studio/managedPolicy'

const window_ = vi.hoisted(() => ({ policy: null as unknown }))
vi.mock('../../../studio/managedPolicy', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../studio/managedPolicy')>()),
  useManagedPolicy: () => window_.policy,
}))
const asked = vi.hoisted(() => ({ routes: [] as string[], welcome: null as unknown }))
vi.mock('../../../studio/environmentStudio', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../studio/environmentStudio')>()),
  askEnvironment: async (
    target: { route: string },
    _capability: unknown,
    _unsupported: unknown,
    work: (client: unknown) => Promise<unknown>,
  ) => {
    asked.routes.push(target.route)
    return { ok: true, value: await work({ welcome: asked.welcome }) }
  },
}))

const { useWorkspaceStore } = await import('../../../store/workspaceStore')
const { useMachineManagedPolicy } = await import('../../../studio/machineManagedPolicy')
const { useLaunchableCliOptions } = await import('./useAgentComposer')
const { SpawnPermissionFooter } = await import('./spawnFooter')

const agents = (limits: NonNullable<ManagedPolicy['limits']>['agents']): ManagedPolicy => ({
  version: 1,
  organization: 'Acme',
  limits: { agents: limits },
})
const managed = (policy: ManagedPolicy): WindowManagedPolicy => ({ policy, organization: 'Acme', supportUrl: null })

function Launcher({ route }: { route: string | null }): React.JSX.Element {
  const policy = useMachineManagedPolicy(route, 'mac-mini')
  const { agents: terminals } = useLaunchableCliOptions(undefined, policy)
  return (
    <>
      <output>{terminals.map((option) => option.value).join(' ')}</output>
      <SpawnPermissionFooter cli="claude-code" fallback="bypass" launch="terminal" managed={policy} />
    </>
  )
}

let root: Root
let host: HTMLDivElement
beforeEach(() => {
  window_.policy = null
  asked.routes.length = 0
  asked.welcome = null
  useWorkspaceStore.setState({
    pluginCatalogStatus: 'ready',
    pluginCatalogEntries: ['claude-code', 'codex'].map((id) => ({
      id,
      kind: 'cli',
      displayName: id,
      binary: id,
      source: 'bundled',
      agentStateCapable: true,
      permissionModes: bundledPermissionModes(id),
    })) as unknown as ReturnType<typeof useWorkspaceStore.getState>['pluginCatalogEntries'],
  })
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
})
afterEach(async () => {
  await act(async () => root.unmount())
  host.remove()
})

const offered = (): string | null => host.querySelector('output')!.textContent
const chip = (): HTMLButtonElement => host.querySelector<HTMLButtonElement>('[data-footer-menu="permissions"]')!

test('a launch here is offered the agents and the levels that this window’s policy allows', async () => {
  window_.policy = managed(agents({ allow: ['claude-code'], maxPermissionMode: 'auto' }))
  await act(async () => root.render(<Launcher route={null} />))
  expect(offered()).toBe('claude-code')
  expect(asked.routes).toEqual([])
  // Bypass is above the cap, so the chip names the level that the launch gets.
  expect(chip().textContent).toBe('Auto')
  await act(async () => chip().click())
  const row = Array.from(document.querySelectorAll<HTMLButtonElement>('[data-preset-option]')).find((each) =>
    each.textContent?.includes('Bypass permissions'),
  )!
  expect(row.disabled).toBe(true)
  expect(row.textContent).toContain('Acme doesn’t allow this level.')
})

test('a launch on another machine follows that machine’s policy, and not this window’s', async () => {
  window_.policy = managed(agents({ allow: ['claude-code'] }))
  asked.welcome = {
    policy: { organization: 'Acme', fingerprint: '0123456789abcdef', document: agents({ allow: ['codex'] }) },
  }
  await act(async () => root.render(<Launcher route="tailnet:mac-mini" />))
  expect(asked.routes).toEqual(['tailnet:mac-mini'])
  expect(offered()).toBe('codex')
})
