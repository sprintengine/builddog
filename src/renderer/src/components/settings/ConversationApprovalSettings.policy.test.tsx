// @vitest-environment jsdom
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { expect, test, vi } from 'vitest'

import type { PolicyPermissionCap } from '../../../../shared/policy/policy-schema'
import { fakePairedStudios } from '../../studio/environmentStudio.double'
import { ConversationApprovalSettings } from './ConversationApprovalSettings'

// The saved rules are kept while a managed policy asks every time, and answer
// nothing. The list says so for each machine by that machine's own policy.

const caps = vi.hoisted(() => ({ own: null as string | null, there: null as string | null }))
const managed = (cap: string | null) =>
  cap && {
    policy: { limits: { agents: { maxPermissionMode: cap as PolicyPermissionCap } } },
    organization: 'Acme',
    supportUrl: null,
  }
vi.mock('../../studio/managedPolicy', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../studio/managedPolicy')>()),
  useManagedPolicy: () => managed(caps.own),
}))
const own = vi.hoisted(() => ({ rules: [] as unknown[] }))
vi.mock('../panels/agentChat/windowChat', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../panels/agentChat/windowChat')>()),
  windowChatServices: () => ({ approvalRules: { list: async () => ({ ok: true, rules: own.rules }) } }),
}))
vi.mock('../../studio/machineManagedPolicy', () => ({ useMachineManagedPolicy: () => managed(caps.there) }))

const ON_HOLD = 'On hold, because Acme wants you to be asked every time.'
const rule = (id: string) => ({
  id,
  label: `Run ${id}`,
  toolName: 'Bash',
  toolKind: 'command',
  workspaceRoot: '/Users/dev/parser',
  createdAt: 1,
})

async function shown(here: string | null, there: string | null, rules = [rule('here')]): Promise<string> {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  Object.assign(caps, { own: here, there })
  own.rules = rules
  const api = {
    meshListConnections: async () => [{ id: 'c1', machineName: 'mac-mini' }],
  }
  ;(window as unknown as { api: unknown }).api = api
  fakePairedStudios(api, { 'conversation.approvalRules': () => ({ ok: true, rules: [rule('there')] }) })
  const host = document.createElement('div')
  const root = createRoot(host)
  await act(async () => root.render(<ConversationApprovalSettings />))
  await act(async () => new Promise((resolve) => setTimeout(resolve, 0)))
  const text = host.textContent ?? ''
  await act(async () => root.unmount())
  return text
}

test('saved rules are said to be on hold on the machine whose policy asks every time, and only there', async () => {
  const [hereHeld, thereHeld] = [await shown('manual', null), await shown(null, 'manual')]
  for (const text of [hereHeld, thereHeld]) {
    expect(text).toContain('Run here')
    expect(text).toContain('Run there')
    expect(text.split(ON_HOLD)).toHaveLength(2)
  }
  expect(hereHeld.indexOf(ON_HOLD)).toBeLessThan(hereHeld.indexOf('On mac-mini'))
  expect(thereHeld.indexOf(ON_HOLD)).toBeGreaterThan(thereHeld.indexOf('On mac-mini'))
  expect(await shown('auto', 'auto')).not.toContain(ON_HOLD)
  expect(await shown('manual', null, [])).not.toContain(ON_HOLD)
})
