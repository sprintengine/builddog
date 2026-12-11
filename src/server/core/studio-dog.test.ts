import assert from 'node:assert/strict'
import { test } from 'vitest'

import { effectiveDogSettings } from '../../shared/dog'
import type { ConversationLaunchRequest } from '../../main/conversation-launch-service'
import { createStudioDog, type StudioDogDeps } from './studio-dog'

// Dog's chat: found by the mark on its agent, made once, and given his prompt.

type Record_ = {
  id: string
  folderPath?: string
  createdAt?: number
  agents: Record<string, { dog?: true; cliPermissionPreset?: 'auto' | 'bypass'; cliPermissionMode?: string }>
}

function harness(overrides: Partial<StudioDogDeps> = {}) {
  const records: Record_[] = [{ id: 'w-other', agents: { a: {} } }]
  const launches: ConversationLaunchRequest[] = []
  const compacted: string[] = []
  const presets: Array<{ workspaceId: string; agentId: string; preset: string }> = []
  const dog = createStudioDog({
    records: () => records,
    record: (id) => records.find((record) => record.id === id),
    launch: async (request) => {
      launches.push(request)
      await Promise.resolve()
      const id = `w-${launches.length}`
      records.push({
        id,
        folderPath: '/Users/dev/.builddog/dog',
        createdAt: launches.length,
        agents: { d: { dog: true } },
      })
      return { ok: true, workspaceId: id, agentId: 'd' } as never
    },
    settings: () => effectiveDogSettings(undefined),
    claudeSignedIn: () => true,
    setAutoCompact: (id) => compacted.push(id),
    setPermissionPreset: (chat, preset) => presets.push({ ...chat, preset }),
    folder: () => '/Users/dev/.builddog/dog',
    makeFolder: async () => undefined,
    readNotes: async () => 'Remember the release train.',
    ...overrides,
  })
  return { dog, records, launches, compacted, presets }
}

test('the first ask makes his chat once, even when two windows ask at once, and later asks find it', async () => {
  const { dog, launches, compacted } = harness()
  assert.equal(dog.chat(), null)
  const [first, second] = await Promise.all([dog.ensure(), dog.ensure()])
  assert.equal(launches.length, 1)
  assert.deepEqual(first, { ok: true, workspaceId: 'w-1', agentId: 'd', created: true })
  assert.deepEqual(second, first)
  assert.deepEqual(await dog.ensure(), { ok: true, workspaceId: 'w-1', agentId: 'd', created: false })
  assert.deepEqual(compacted, ['w-1'])
  const request = launches[0]
  assert.equal(request.dog, true)
  assert.equal(request.chatName, 'Dog')
  assert.equal(request.permissionPreset, 'bypass')
  assert.deepEqual(request.newChatIn, { folderPath: '/Users/dev/.builddog/dog' })
  assert.equal(request.cli, 'claude-code')
  assert.equal(request.cliModel, 'claude-opus-5-5')
})

test('a chat of his that was made in another mode is moved to full access, and one already there is left', () => {
  const { dog, records, presets } = harness()
  dog.holdFullAccess()
  assert.deepEqual(presets, [])
  records.push({ id: 'w-dog', createdAt: 1, agents: { d: { dog: true, cliPermissionPreset: 'auto' } } })
  dog.holdFullAccess()
  assert.deepEqual(presets, [{ workspaceId: 'w-dog', agentId: 'd', preset: 'bypass' }])
  records[1].agents.d.cliPermissionPreset = 'bypass'
  dog.holdFullAccess()
  assert.equal(presets.length, 1)
})

test('a chosen model wins, and without Claude he starts on GPT 6.2 Sol', async () => {
  const chosen = harness({
    settings: () => ({ ...effectiveDogSettings(undefined), model: { cli: 'codex', model: 'm' } }),
  })
  await chosen.dog.ensure()
  assert.equal(chosen.launches[0].cliModel, 'm')
  const noClaude = harness({ claudeSignedIn: () => false })
  await noClaude.dog.ensure()
  assert.deepEqual([noClaude.launches[0].cli, noClaude.launches[0].cliModel], ['codex', 'gpt-6.2-sol'])
})

test('a folder that cannot be made answers unavailable and launches nothing', async () => {
  const { dog, launches } = harness({
    makeFolder: async () => {
      throw new Error('read-only')
    },
  })
  const answer = await dog.ensure()
  assert.equal(answer.ok, false)
  assert.equal(launches.length, 0)
})

test('only his chat is his, and only his chat gets his prompt with his notes', async () => {
  const { dog } = harness()
  await dog.ensure()
  assert.equal(dog.isDogChat({ workspaceId: 'w-1', agentId: 'd' }), true)
  assert.equal(dog.isDogChat({ agentId: 'd' }), true)
  assert.equal(dog.isDogChat({ workspaceId: 'w-other', agentId: 'a' }), false)
  assert.equal(await dog.instructionFor({ workspaceId: 'w-other', agentId: 'a' }), null)
  const prompt = await dog.instructionFor({ workspaceId: 'w-1', agentId: 'd' })
  assert.match(prompt ?? '', /You are Dog/u)
  assert.match(prompt ?? '', /Remember the release train\./u)
  assert.match(prompt ?? '', /\/Users\/dev\/\.builddog\/dog\/notes\.md/u)
})

test('a sub-agent in his chat is not Dog, and his notes stay in his own folder', async () => {
  const { dog, records } = harness()
  await dog.ensure()
  const his = records.find((record) => record.id === 'w-1')!
  his.agents.sub = {}
  his.folderPath = '/Users/dev/projects/app'
  assert.equal(await dog.instructionFor({ workspaceId: 'w-1', agentId: 'sub' }), null)
  assert.match(
    (await dog.instructionFor({ workspaceId: 'w-1', agentId: 'd' })) ?? '',
    /\/Users\/dev\/\.builddog\/dog\/notes\.md/u,
  )
})

test("a CLI chosen with no model starts on that CLI's own default", async () => {
  const { dog, launches } = harness({
    settings: () => ({ ...effectiveDogSettings(undefined), model: { cli: 'cursor', model: '' } }),
  })
  await dog.ensure()
  assert.equal(launches[0].cli, 'cursor')
  assert.equal('cliModel' in launches[0], false)
})
