// @vitest-environment jsdom
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { expect, test } from 'vitest'

import { StudioError } from '../../../../../packages/client-runtime/src/public'
import { environmentsForTest } from '../../hooks/environments.double'
import { resetEnvironmentsForTests } from '../../hooks/useEnvironments'
import { fakePairedStudios } from '../../studio/environmentStudio.double'
import { ConversationApprovalSettings } from './ConversationApprovalSettings'

// Settings lists the "always allow" rules that each other machine's chats run
// with beside this computer's (each paired desktop, and each WSL distribution,
// SSH machine and container of this desktop's), and revokes one there.

test('a paired machine’s rules are listed under it, and revoked there', async () => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  // Each machine's rules as its Studio keeps them, a project by its folder.
  let rules = [
    {
      id: 'r1',
      label: 'Run npm test',
      toolName: 'Bash',
      toolKind: 'command',
      workspaceRoot: '/Users/dev/parser',
      createdAt: 1,
    },
  ]
  const api = {
    conversationApprovalRules: async () => ({ ok: true, rules: [] }),
    meshListConnections: async () => [
      { id: 'c1', machineName: 'mac-mini' },
      { id: 'c2', machineName: 'build-box' },
    ],
  }
  ;(window as unknown as { api: unknown }).api = api
  const studio = fakePairedStudios(api, {
    'conversation.approvalRules': (_params, connectionId) => {
      // build-box's Studio is from before the rules were shared.
      if (connectionId !== 'c1') throw new StudioError('unknown_method', 'No such method.')
      return { ok: true, rules }
    },
    'conversation.revokeApprovalRule': () => {
      rules = []
      return { ok: true }
    },
  })
  const host = document.createElement('div')
  document.body.appendChild(host)
  const root = createRoot(host)
  await act(async () => root.render(<ConversationApprovalSettings />))
  await act(async () => new Promise((resolve) => setTimeout(resolve, 0)))
  expect(host.textContent).toContain('On mac-mini')
  expect(host.textContent).toContain('Run npm test')
  expect(host.textContent).toContain('parser')
  expect(host.textContent).toContain('build-box doesn’t share its chat permissions yet. Update BuildDog there.')
  const revoke = host.querySelector<HTMLButtonElement>('button[aria-label="Revoke Run npm test on mac-mini"]')
  await act(async () => revoke!.click())
  await act(async () => new Promise((resolve) => setTimeout(resolve, 0)))
  expect(studio.writes()).toEqual([
    { connectionId: 'c1', method: 'conversation.revokeApprovalRule', params: { ruleId: 'r1' } },
  ])
  expect(host.textContent).toContain('No remembered permissions.')
  await act(async () => root.unmount())
  host.remove()
})

test('the rules of a WSL distribution and an SSH machine of this desktop’s are listed under each, and revoked there', async () => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  resetEnvironmentsForTests()
  // Each server keeps the rules that its own chats saved.
  const kept: Record<string, Array<Record<string, unknown>>> = {
    'wsl:Ubuntu': [{ id: 'w1', label: 'Run cargo test', toolName: 'Bash', toolKind: 'command', createdAt: 1 }],
    'ssh:build-box': [],
    'ssh:old-box': [{ id: 'o1', label: 'Run make', toolName: 'Bash', toolKind: 'command', createdAt: 1 }],
  }
  const environments = environmentsForTest({
    hosts: [
      { id: 'local', label: 'This Mac' },
      { id: 'wsl:Ubuntu', label: 'Ubuntu', state: 'ready' },
    ],
    ssh: [
      { id: 'build-box', label: 'build-box', state: 'connected' },
      // Not connected: it is not signed in to, or started, to be asked.
      { id: 'old-box', label: 'old-box', state: 'idle' },
    ],
  })
  const api = {
    conversationApprovalRules: async () => ({ ok: true, rules: [] }),
    meshListConnections: async () => [],
    environmentsList: async () => environments,
    onEnvironmentsChanged: () => () => undefined,
  }
  ;(window as unknown as { api: unknown }).api = api
  const studio = fakePairedStudios(api, {
    'conversation.approvalRules': (_params, route) => ({ ok: true, rules: kept[route] ?? [] }),
    'conversation.revokeApprovalRule': (params, route) => {
      kept[route] = (kept[route] ?? []).filter((rule) => rule.id !== params.ruleId)
      return { ok: true }
    },
  })
  const host = document.createElement('div')
  document.body.appendChild(host)
  const root = createRoot(host)
  await act(async () => root.render(<ConversationApprovalSettings />))
  for (let tries = 0; !host.textContent?.includes('Run cargo test') && tries < 20; tries++)
    await act(async () => new Promise((resolve) => setTimeout(resolve, 10)))
  expect(host.textContent).toContain('On Ubuntu')
  expect(host.textContent).toContain('Run cargo test')
  // A server with no rules is not listed, and one that is not answering is not asked.
  expect(host.textContent).not.toContain('On build-box')
  expect(host.textContent).not.toContain('Run make')
  expect(studio.calls.map((call) => call.connectionId).sort()).toEqual(['ssh:build-box', 'wsl:Ubuntu'])
  const revoke = host.querySelector<HTMLButtonElement>('button[aria-label="Revoke Run cargo test on Ubuntu"]')
  await act(async () => revoke!.click())
  await act(async () => new Promise((resolve) => setTimeout(resolve, 0)))
  expect(studio.writes()).toEqual([
    { connectionId: 'wsl:Ubuntu', method: 'conversation.revokeApprovalRule', params: { ruleId: 'w1' } },
  ])
  expect(host.textContent).not.toContain('On Ubuntu')
  await act(async () => root.unmount())
  host.remove()
  resetEnvironmentsForTests()
})
