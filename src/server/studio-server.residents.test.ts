import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'vitest'

import { ownedServers } from './studio-server.test-helper'

// The server in the long-lived agents' container, end to end but for its
// browser: the built server is run with the variables that the image sets, and
// an owner's connection makes an agent's chat, reads its computer and deletes
// it. A server that is run without them has no such capability. The browser is
// in residents/computer/residents-computer.docker.test.ts.

const { withServer } = ownedServers('residents')

test('the server in the agents’ container makes, keeps and deletes an agent’s chat', async () => {
  await withServer('on', { BUILDDOG_RESIDENTS: '1', BUILDDOG_RESIDENTS_BROWSER: '0' }, async (owner, home) => {
    const made = await owner.request('resident.chat', {
      commandId: 'make',
      id: 'biscuit',
      name: 'Biscuit',
      job: 'Look after the invoices.',
      model: { cli: 'claude-code', model: '' },
    })
    assert.equal(made.created, true)
    const again = await owner.request('resident.chat', { commandId: 'open', id: 'biscuit', name: 'Biscuit' })
    assert.deepEqual(again, { ...made, created: false })
    const folder = join(home, 'agents', 'biscuit')
    assert.equal(JSON.parse(readFileSync(join(folder, 'agent.json'), 'utf8')).job, 'Look after the invoices.')
    const { workspaces } = await owner.request('workspaces.list', {})
    assert.equal(workspaces.find((each) => each.id === made.workspaceId)?.resident, true)

    const view = await owner.request('computer.state', { resident: 'biscuit' })
    assert.equal(view.available, false)
    await assert.rejects(owner.request('computer.state', { resident: 'nobody' }), /not on this computer/u)
    await owner.request('computer.close', { commandId: 'close' })

    await owner.request('resident.forget', { commandId: 'forget', id: 'biscuit' })
    assert.equal(existsSync(folder), false)
    assert.deepEqual((await owner.request('workspaces.list', {})).workspaces, [])
  })
}, 60_000)

test('any other server has no agents’ computer', async () => {
  await withServer('off', {}, async (owner) => {
    await assert.rejects(owner.request('computer.state', { resident: 'biscuit' }))
  })
}, 60_000)
