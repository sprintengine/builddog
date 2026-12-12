import assert from 'node:assert/strict'
import { test } from 'vitest'

import { effectiveDogSettings, type EffectiveDogSettings } from '../../shared/dog'
import { conversationProviderForCli } from '../../shared/conversation-harness'
import type { ConversationLaunchRequest } from '../../main/conversation-launch-service'
import { createStudioDog, type StudioDogDeps } from './studio-dog'

// Dog's chat: found by the mark on its agent, made once, and given his prompt.

type Agent_ = {
  dog?: true
  conversation?: { providerId: string; modelId: string }
  cliPermissionPreset?: 'auto' | 'bypass'
  cliPermissionMode?: string
}
type Record_ = {
  id: string
  folderPath?: string
  createdAt?: number
  settledAt?: number
  agents: Record<string, Agent_>
}
type Chat_ = { workspaceId: string; agentId: string }

function harness(overrides: Partial<StudioDogDeps> = {}, refuseLaunch: () => boolean = () => false) {
  const records: Record_[] = [{ id: 'w-other', agents: { a: {} } }]
  const launches: ConversationLaunchRequest[] = []
  const compacted: string[] = []
  const presets: Array<{ workspaceId: string; agentId: string; preset: string }> = []
  const switched: Array<[Chat_, string]> = []
  const released: Chat_[] = []
  const dog = createStudioDog({
    records: () => records,
    record: (id) => records.find((record) => record.id === id),
    launch: async (request) => {
      await Promise.resolve()
      if (refuseLaunch()) return { ok: false, code: 'unavailable', message: 'Codex is not installed.' } as never
      launches.push(request)
      const id = `w-${launches.length}`
      records.push({
        id,
        folderPath: '/Users/dev/.builddog/dog',
        createdAt: launches.length,
        agents: {
          d: {
            dog: true,
            conversation: {
              providerId: conversationProviderForCli(request.cli)!,
              modelId: request.cliModel || 'default',
            },
          },
        },
      })
      return { ok: true, workspaceId: id, agentId: 'd' } as never
    },
    settings: () => effectiveDogSettings(undefined),
    installedClis: async () => ({ 'claude-code': true, codex: true }),
    setModel: async (chat, modelId) => {
      switched.push([chat, modelId])
    },
    release: (chat) => {
      released.push(chat)
      delete records.find((record) => record.id === chat.workspaceId)!.agents[chat.agentId]!.dog
    },
    setAutoCompact: (id) => compacted.push(id),
    setPermissionPreset: (chat, preset) => presets.push({ ...chat, preset }),
    folder: () => '/Users/dev/.builddog/dog',
    makeFolder: async () => undefined,
    readNotes: async () => 'Remember the release train.',
    ...overrides,
  })
  return { dog, records, launches, compacted, presets, switched, released }
}

/** Settings that a test changes as it goes, as the owner does in Settings. */
function changing(model: EffectiveDogSettings['model'] = null) {
  const current = { ...effectiveDogSettings(undefined), model }
  return { current, settings: () => current }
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

test('his chat is brought back when it was settled, since a settled chat is in no list to open him from', async () => {
  const unsettled: string[] = []
  const { dog, records } = harness({ unsettle: (id) => unsettled.push(id) })
  await dog.ensure()
  await dog.ensure()
  assert.deepEqual(unsettled, [])
  records.find((record) => record.id === 'w-1')!.settledAt = 1
  assert.deepEqual(await dog.ensure(), { ok: true, workspaceId: 'w-1', agentId: 'd', created: false })
  assert.deepEqual(unsettled, ['w-1'])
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

test('a chosen model wins, and with only Codex installed he starts on GPT 6.2 Sol', async () => {
  const chosen = harness({
    settings: () => ({ ...effectiveDogSettings(undefined), model: { cli: 'codex', model: 'm' } }),
  })
  await chosen.dog.ensure()
  assert.equal(chosen.launches[0].cliModel, 'm')
  const codexOnly = harness({ installedClis: async () => ({ 'claude-code': false, codex: true }) })
  await codexOnly.dog.ensure()
  assert.deepEqual([codexOnly.launches[0].cli, codexOnly.launches[0].cliModel], ['codex', 'gpt-6.2-sol'])
  // A Claude Code that could not be checked is not taken as installed.
  const unchecked = harness({ installedClis: async () => ({ codex: true }) })
  await unchecked.dog.ensure()
  assert.equal(unchecked.launches[0].cli, 'codex')
  const neither = harness({ installedClis: async () => ({}) })
  await neither.dog.ensure()
  assert.equal(neither.launches[0].cli, 'claude-code')
})

test('a model on the CLI that his chat runs on is switched to in his chat, from its next turn', async () => {
  const set = changing()
  const { dog, launches, switched } = harness({ settings: set.settings })
  const made = await dog.ensure()
  assert.ok(made.ok)
  set.current.model = { cli: 'claude-code', model: 'claude-sonnet-5' }
  await dog.followModel()
  assert.deepEqual(switched, [[{ workspaceId: 'w-1', agentId: 'd' }, 'claude-sonnet-5']])
  // His button opens the same chat.
  assert.deepEqual(await dog.ensure(), { ok: true, workspaceId: 'w-1', agentId: 'd', created: false })
  assert.equal(launches.length, 1)
  // The model that his chat already runs on, or one on another CLI, is not switched to.
  set.current.model = { cli: 'claude-code', model: 'claude-opus-5-5' }
  await dog.followModel()
  set.current.model = { cli: 'codex', model: 'gpt-6.2-sol' }
  await dog.followModel()
  assert.equal(switched.length, 1)
})

test('a model on another CLI gives him a new chat there, and the old one stays as an ordinary chat', async () => {
  const set = changing()
  const { dog, launches, released, records } = harness({ settings: set.settings })
  await dog.ensure()
  set.current.model = { cli: 'codex', model: 'gpt-6.2-sol' }
  const [first, second] = await Promise.all([dog.ensure(), dog.ensure()])
  assert.deepEqual(first, { ok: true, workspaceId: 'w-2', agentId: 'd', created: true })
  assert.deepEqual(second, first)
  assert.equal(launches.length, 2)
  assert.deepEqual([launches[1].cli, launches[1].cliModel], ['codex', 'gpt-6.2-sol'])
  assert.deepEqual(released, [{ workspaceId: 'w-1', agentId: 'd' }])
  assert.ok(records.find((record) => record.id === 'w-1')?.agents.d)
  assert.equal(dog.isDogChat({ workspaceId: 'w-1', agentId: 'd' }), false)
  assert.equal(dog.isDogChat({ workspaceId: 'w-2', agentId: 'd' }), true)
})

test('a launch that fails keeps the chat that he had', async () => {
  const set = changing()
  let refuse = false
  const { dog, released } = harness({ settings: set.settings }, () => refuse)
  await dog.ensure()
  set.current.model = { cli: 'codex', model: 'gpt-6.2-sol' }
  refuse = true
  assert.equal((await dog.ensure()).ok, false)
  assert.deepEqual(released, [])
  assert.deepEqual(dog.chat(), { workspaceId: 'w-1', agentId: 'd' })
})

test('a chat whose CLI is no longer installed is made again on a CLI that is', async () => {
  let installed: Record<string, boolean> = { 'claude-code': true, codex: true }
  const { dog, launches, released } = harness({ installedClis: async () => installed })
  await dog.ensure()
  assert.equal(launches[0].cli, 'claude-code')
  // Not checked is not missing.
  installed = { codex: true }
  assert.equal((await dog.ensure()).ok && launches.length, 1)
  installed = { 'claude-code': false, codex: true }
  const moved = await dog.ensure()
  assert.deepEqual(moved, { ok: true, workspaceId: 'w-2', agentId: 'd', created: true })
  assert.equal(launches[1].cli, 'codex')
  assert.deepEqual(released, [{ workspaceId: 'w-1', agentId: 'd' }])
  // With neither of his CLIs installed there is nowhere to move him, so he keeps the chat that he has.
  installed = { 'claude-code': false, codex: false }
  assert.equal((await dog.ensure()).ok && launches.length, 2)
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
