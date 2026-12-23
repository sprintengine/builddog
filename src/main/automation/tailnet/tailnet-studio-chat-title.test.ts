import assert from 'node:assert/strict'
import { afterEach, test } from 'vitest'

import { createStudioChatLifecycleDomain } from '../../../server/chat-lifecycle/chat-lifecycle-domain'
import type { WorkspaceRegistryActor } from '../../../shared/workspace-registry'
import type { RegeneratedTitle } from '../../text-generation/chat-titler'
import { deviceRig, refusalOf } from './tailnet-studio.test-helper'

// Regenerate title on another machine's chat, on the real tailnet listener
// (`chat-regenerate-title`): that machine's own model writes the title, once
// per command id, and the chat is renamed there as a rename is; what the
// model or the chat refuses leaves the name alone; a pairing that may only
// follow is refused; a server that writes no titles does not say it does.

const cleanups: Array<() => Promise<void> | void> = []
afterEach(async () => {
  for (const cleanup of cleanups.splice(0).reverse()) await cleanup()
})

async function rig(write?: (workspaceId: string) => Promise<RegeneratedTitle>) {
  const renamed: Array<{ workspaceId: string; name: string; actor: WorkspaceRegistryActor }> = []
  const chatLifecycle = createStudioChatLifecycleDomain({
    lifecycle: {
      rename: (workspaceId: string, name: string, actor: WorkspaceRegistryActor) => {
        renamed.push({ workspaceId, name, actor })
        return { ok: true, workspaceId, name }
      },
    } as never,
    deletion: () => ({ plan: async () => [], delete: async () => [] }),
    hasChat: (workspaceId) => workspaceId !== 'ws-gone',
    searchChats: async () => ({ chats: [], truncated: false }),
    ...(write ? { writeTitle: write } : {}),
  })
  const r = await deviceRig({ chatLifecycle })
  cleanups.push(() => r.dispose())
  return Object.assign(r, { renamed })
}

test('a pairing that may drive a chat has it named again there, once per command', async () => {
  let written = 0
  const r = await rig(async () => ({ ok: true, title: `Title ${(written += 1)}` }))
  const device = await r.client(r.pair(['conversation:operate']).token)
  assert.ok(device.supports('chat-regenerate-title'))
  const ask = () => device.rpc['conversation.regenerateTitle']({ workspaceId: 'ws-1', commandId: 't1' })
  assert.deepEqual(await ask(), { name: 'Title 1' })
  assert.deepEqual(await ask(), { name: 'Title 1' })
  assert.deepEqual(r.renamed, [{ workspaceId: 'ws-1', name: 'Title 1', actor: 'mobile' }])
})

test('a title that was not written leaves the name alone, and says which kind of refusal it is', async () => {
  const r = await rig(async (workspaceId) =>
    workspaceId === 'ws-empty'
      ? { ok: false, code: 'conflict', message: 'Send a message first.' }
      : { ok: false, code: 'unavailable', message: 'The model did not answer.' },
  )
  const device = await r.client(r.pair(['conversation:operate']).token)
  const code = (workspaceId: string) =>
    refusalOf(device.rpc['conversation.regenerateTitle']({ workspaceId, commandId: workspaceId }))
  assert.equal(await code('ws-empty'), 'conflict')
  assert.equal(await code('ws-1'), 'unavailable')
  assert.equal(await code('ws-gone'), 'not_found')
  assert.deepEqual(r.renamed, [])
})

test('a pairing that may only follow is refused; a server that writes no titles does not say it does', async () => {
  const r = await rig(async () => ({ ok: true, title: 'Never' }))
  const reader = await r.client(r.pair(['conversation:read']).token)
  assert.equal(
    await refusalOf(reader.rpc['conversation.regenerateTitle']({ workspaceId: 'ws-1', commandId: 't1' })),
    'scope_required',
  )
  assert.deepEqual(r.renamed, [])

  const without = await rig()
  const device = await without.client(without.pair(['conversation:operate']).token)
  assert.ok(device.supports('chat-lifecycle'))
  assert.equal(device.supports('chat-regenerate-title'), false)
})
