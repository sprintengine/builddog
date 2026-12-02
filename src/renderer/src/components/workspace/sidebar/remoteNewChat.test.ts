import assert from 'node:assert/strict'
import { test } from 'vitest'

import type { EnvironmentEntry } from '../../../../../shared/environments'
import { remoteNewChatTarget } from './remoteNewChat'

const entry = (environmentId: string, routes: unknown[]): EnvironmentEntry =>
  ({ environmentId, displayName: environmentId, routes, machine: { kind: 'local' } }) as unknown as EnvironmentEntry

const environments = [
  entry('env-here', [{ kind: 'local' }]),
  entry('env-ubuntu', [{ kind: 'wsl', distro: 'Ubuntu' }]),
  entry('env-box', [{ kind: 'ssh', machine: 'm1' }]),
  entry('env-mini', [{ kind: 'tailnet', connection: 'c1' }]),
]
const operate = () => 'operate'

test('New chat in project on a WSL distribution’s chat opens in its project’s folder, as this computer spells it', () => {
  const folder = '\\\\wsl.localhost\\Ubuntu\\home\\dev\\tide'
  const chat = { route: 'wsl:Ubuntu', workspaceId: 'w-1', projectFolder: folder, workspaceRoot: `${folder}\\slot` }
  assert.deepEqual(remoteNewChatTarget(chat, environments, operate, true), { folder })
  // With no project, its own folder; with neither, nothing to open.
  assert.deepEqual(remoteNewChatTarget({ ...chat, projectFolder: null }, environments, operate, true), {
    folder: `${folder}\\slot`,
  })
  assert.equal(
    remoteNewChatTarget({ ...chat, projectFolder: null, workspaceRoot: null }, environments, operate, true),
    null,
  )
})

test('on an SSH machine’s or a paired desktop’s chat it opens New chat on that machine, where this window may start one', () => {
  for (const route of ['ssh:m1', 'tailnet:c1']) {
    const chat = { route, workspaceId: 'w-2', projectFolder: '/home/dev/app', workspaceRoot: '/home/dev/app' }
    assert.deepEqual(remoteNewChatTarget(chat, environments, operate, true), {
      machine: { route, workspaceId: 'w-2' },
    })
    assert.equal(
      remoteNewChatTarget(chat, environments, () => 'read', true),
      null,
      'read only',
    )
    assert.equal(remoteNewChatTarget(chat, environments, operate, false), null, 'no door to open there')
  }
})
