// @vitest-environment jsdom
import React, { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'

import { useWorkspaceStore } from '../../store/workspaceStore'
import { useToastStore } from '../../store/toastStore'
import { ConfirmActionHost } from '../actions/confirmAction'

const providers = vi.hoisted(() => ({ secretStatus: vi.fn(), setSecret: vi.fn(), clearSecret: vi.fn() }))
vi.mock('../panels/agentChat/windowChat', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../panels/agentChat/windowChat')>()),
  windowChatServices: () => ({ providers }),
}))
vi.mock('../../studio/agentSettings', () => import('../../studio/agentSettings.double'))
const { AgentClisSection, useAgentCliRuns } = await import('./AgentClisSection')

// The API key of an agent: a failure says why and leaves the field usable, and
// taking a key away asks first, since chats stop working without it.

const answer = (configured: boolean) => ({
  ok: true,
  status: { configured, source: configured ? 'stored' : 'none', persistence: 'encrypted' },
})

function Section() {
  const runs = useAgentCliRuns()
  return (
    <AgentClisSection
      machine={{ id: 'local', label: 'This Mac' }}
      machineAvailability={null}
      onMachineReload={() => undefined}
      showMachine={false}
      runs={{ ...runs, open: { machineId: 'local', cliId: 'zai' } }}
      updateBadgeClis={new Set()}
    />
  )
}

let root: Root
let host: HTMLDivElement
const button = (name: string) =>
  [...document.querySelectorAll('button')].filter((each) => each.textContent?.trim() === name).at(-1)!

beforeEach(async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
  Object.assign(window, { api: { platform: 'darwin' } })
  useToastStore.setState({ toasts: [] })
  useWorkspaceStore.setState({
    pluginCatalogEntries: [
      { id: 'zai', kind: 'cli', displayName: 'Z.AI', binary: 'zai', source: 'bundled', auth: { label: 'API key' } },
    ],
    pluginCatalogStatus: 'ready',
    cliAvailability: { zai: { cli: 'zai', installed: true, resolvedPath: '/bin/zai', version: '1.0.0' } },
    cliAvailabilityStatus: 'ready',
  } as never)
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
})
afterEach(async () => {
  await act(async () => root.unmount())
  host.remove()
})
const render = () =>
  act(async () =>
    root.render(
      <>
        <Section />
        <ConfirmActionHost />
      </>,
    ),
  )

test('a key that cannot be saved says why, and the field can be used again', async () => {
  providers.secretStatus.mockResolvedValue(answer(false))
  providers.setSecret.mockRejectedValue(new Error('EACCES: permission denied, open'))
  await render()
  const field = host.querySelector<HTMLInputElement>('input[type="password"]')!
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(field, 'key-1')
    field.dispatchEvent(new Event('input', { bubbles: true }))
  })
  await act(async () => button('Save').click())
  expect(useToastStore.getState().toasts.at(-1)?.title).toBe('Couldn’t save the Z.AI API key')
  expect(useToastStore.getState().toasts.at(-1)?.description).not.toContain('EACCES')
  expect(field.disabled).toBe(false)
  expect(field.value).toBe('key-1')
})

test('removing a key asks first, and says what stops working', async () => {
  providers.secretStatus.mockResolvedValue(answer(true))
  providers.clearSecret.mockResolvedValue(answer(false))
  await render()
  await act(async () => button('Remove').click())
  expect(providers.clearSecret).not.toHaveBeenCalled()
  expect(document.querySelector('[role="dialog"]')?.textContent).toContain('Chats with Z.AI stop working')
  await act(async () => button('Remove').click())
  expect(providers.clearSecret).toHaveBeenCalledWith({ providerId: 'zai' })
  expect(host.querySelector('input[type="password"]')).not.toBeNull()
})
