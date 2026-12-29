import assert from 'node:assert/strict'
import { existsSync, mkdirSync, readdirSync, writeFileSync } from 'node:fs'
import { delimiter, join } from 'node:path'
import { test } from 'vitest'

import type { StudioClient } from '../../packages/client-runtime/src/public'
import { ownedServers } from './studio-server.test-helper'

// A project, end to end on a server with no window: made, given its first
// message, found again by the next run of the server, renamed and deleted. The
// chat runs the stand-in agent CLI of tests/docker/bin.

const { withServer, scratch } = ownedServers('projects')
const AGENTS = join(__dirname, '..', '..', 'tests', 'docker', 'bin')

async function until<T>(read: () => Promise<T | null | undefined | false>): Promise<T> {
  for (const start = Date.now(); Date.now() - start < 20_000;) {
    const value = await read()
    if (value) return value
    await new Promise((resolve) => setTimeout(resolve, 50))
  }
  throw new Error('It never happened.')
}

test('a project keeps one chat, over a restart, and is deleted without its repository', async () => {
  const variables = { PATH: [AGENTS, process.env.PATH].join(delimiter) }
  const only = async (owner: StudioClient) => (await owner.request('projects.list', {})).projects[0]
  let id = ''
  let chatId = ''
  await withServer('one', variables, async (owner) => {
    const repository = join(scratch(), 'one', 'acme')
    mkdirSync(repository)
    writeFileSync(join(repository, 'README.md'), 'Acme')
    const made = await owner.request('projects.create', {
      commandId: 'make',
      name: 'Billing',
      glyph: 'chart',
      hue: 210,
      repositories: [repository],
    })
    id = made.project.id
    const first = { projectId: id, cli: 'opencode', prompt: 'Fix the login page on phones', commandId: 'first' }
    const { conversation } = await owner.request('conversation.create', first)
    chatId = conversation.workspaceId
    assert.deepEqual(
      (await owner.request('conversation.create', first)).conversation.workspaceId,
      chatId,
      'a create that is sent again finds the chat that the first one made',
    )
    await assert.rejects(
      owner.request('conversation.create', { ...first, commandId: 'second' }),
      /already has its chat/u,
    )
    const listed = (await owner.request('workspaces.list', {})).workspaces.find((each) => each.id === chatId)
    assert.deepEqual([listed?.projectId, listed?.name, listed?.folderPath], [id, 'Billing', repository])
    const project = await until(async () => {
      const now = await only(owner)
      return now?.work.state === 'done' && now
    })
    assert.deepEqual([project.chatId, project.agentId], [chatId, conversation.agentId])
    const after = (await owner.request('workspaces.list', {})).workspaces.find((each) => each.id === chatId)
    assert.equal(after?.name, 'Billing', "a project's chat keeps the project's name, whatever is said in it")
  })
  await withServer('one', variables, async (owner) => {
    const kept = await only(owner)
    assert.deepEqual([kept?.id, kept?.chatId, kept?.work.state], [id, chatId, 'idle'])
    await owner.request('projects.update', { commandId: 'name', id, name: 'Invoices' })
    const listed = (await owner.request('workspaces.list', {})).workspaces.find((each) => each.id === chatId)
    assert.equal(listed?.name, 'Invoices')
    const folder = join(scratch(), 'one', 'data', 'projects')
    assert.deepEqual(readdirSync(folder), ['billing'])
    await owner.request('projects.delete', { commandId: 'delete', id })
    assert.deepEqual((await owner.request('workspaces.list', {})).workspaces, [])
    assert.deepEqual([await only(owner), readdirSync(folder)], [undefined, []])
    assert.ok(existsSync(join(scratch(), 'one', 'acme', 'README.md')))
  })
}, 90_000)
