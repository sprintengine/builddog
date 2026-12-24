import assert from 'node:assert/strict'
import { test } from 'vitest'

import type { WorkingChat } from '../../../../../shared/background-mode'
import type { EnvironmentEntry } from '../../../../../shared/environments'
import type { ResidentDesktop } from '../../../studio/residents'
import { createWorkingChatsReport, workingElsewhere } from './workingChatsReport'

type Row = Parameters<typeof workingElsewhere>[0][number]

const row = (workspaceId: string, over: Partial<Row> = {}): Row => ({
  environmentId: 'env-mac-mini',
  workspaceId,
  title: `Chat ${workspaceId}`,
  activity: 'working',
  lastKnown: null,
  ...over,
})

const desktop = (name: string | null, id: string, state: string): ResidentDesktop =>
  ({
    target: { route: `tailnet:${id}`, name: name ?? '' },
    name,
    snapshot: {
      availability: 'on',
      residents: [{ id, name: 'Rex', state, chat: { environmentId: `env-${id}`, workspaceId: 'w', agentId: 'a' } }],
    },
  }) as unknown as ResidentDesktop

const environment = (id: string, state: EnvironmentEntry['connection']['state'] = 'up') =>
  ({ routes: [{ kind: 'tailnet', connection: id }], connection: { state } }) as unknown as EnvironmentEntry

test('only what a machine says is working now is told', () => {
  const rows = [
    row('1'),
    row('2', { activity: 'idle' }),
    row('3', { activity: 'needs-input' }),
    row('4', { lastKnown: { reason: 'not-connected' } as Row['lastKnown'] }),
    row('5', { environmentId: null }),
  ]
  const desktops = [
    desktop(null, 'own', 'working'),
    desktop('mac-mini', 'mini', 'working'),
    desktop('build-box', 'box', 'idle'),
  ]
  assert.deepEqual(workingElsewhere(rows, desktops, [environment('mini'), environment('box')]), [
    { name: 'Chat 1', environmentId: 'env-mac-mini', chatId: '1' },
    { name: 'Rex', environmentId: 'env-mini', chatId: 'w' },
  ])
})

test('main is told at first, and then only when what is working changes', () => {
  const sent: WorkingChat[][] = []
  const report = createWorkingChatsReport(async (chats) => void sent.push(chats))
  report.chats([])
  report.environments([environment('mini')])
  assert.deepEqual(sent, [[]], 'a reloaded page clears what the page before it told')
  report.chats([row('1')])
  report.chats([row('1'), row('2', { activity: 'idle' })])
  report.residents([desktop('mac-mini', 'mini', 'idle')])
  assert.equal(sent.length, 2)
  report.residents([desktop('mac-mini', 'mini', 'working')])
  assert.equal(sent.at(-1)!.length, 2)
})

test('an agent of a paired desktop is counted only while that desktop answers, and main is told when that changes', () => {
  const sent: WorkingChat[][] = []
  const report = createWorkingChatsReport(async (chats) => void sent.push(chats))
  report.environments([environment('mini')])
  report.residents([desktop('mac-mini', 'mini', 'working')])
  assert.equal(sent.at(-1)!.length, 1)
  for (const state of ['connecting', 'offline', 'signed-out', 'unknown'] as const) {
    report.environments([environment('mini', state)])
    assert.deepEqual(sent.at(-1), [], state)
    report.environments([environment('mini')])
    assert.equal(sent.at(-1)!.length, 1)
  }
  report.environments([])
  assert.deepEqual(sent.at(-1), [], 'its pairing is gone')
})
