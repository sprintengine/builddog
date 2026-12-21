import assert from 'node:assert/strict'
import { test } from 'vitest'

import { STUDIO_SESSION_CONTROLS_CAPABILITY } from '../../../packages/studio-protocol/src/public'
import type { AgentPhaseEvent } from '../../shared/agent-runtime'
import { createMachineChatAttention, machineChatPhase, type AttentionClient } from './machine-chat-attention'

// The chats on this desktop's own WSL distributions, SSH machines and
// containers reach the shell's banners, badge and keep-awake on the channel
// that its own chats take, marked with the server that holds them.

const turnEnd = {
  workspaceId: 'ws-1',
  agentId: 'agent-1',
  executionId: 's1',
  phase: 'idle',
  previousPhase: 'thinking',
  event: 'turn_completed',
  turnEnd: true,
  turnFailure: false,
  ts: 7,
  title: 'Fix the parser',
}

function fakeServer(environmentId: string, options: { serves?: boolean } = {}) {
  const followers = new Set<(payload: unknown) => void>()
  let end: () => void = () => undefined
  const client = {
    welcome: { environment: { id: environmentId } },
    supports: (capability: string) => options.serves !== false && capability === STUDIO_SESSION_CONTROLS_CAPABILITY,
    subscribe: (topic: string, _params: unknown, listener: { onPayload(payload: unknown): void }) => {
      assert.equal(topic, 'conversation.attention')
      followers.add(listener.onPayload)
      return () => followers.delete(listener.onPayload)
    },
    closed: new Promise<void>((resolve) => {
      end = resolve
    }),
  } as unknown as AttentionClient
  return {
    client,
    push: (payload: unknown) => {
      for (const follower of [...followers]) follower(payload)
    },
    followers: () => followers.size,
    close: () => end(),
  }
}

test('a chat on a WSL distribution says its phase to the shell, marked with its server', () => {
  const emitted: AgentPhaseEvent[] = []
  const attention = createMachineChatAttention({ emit: (event) => emitted.push(event) })
  const wsl = fakeServer('env-wsl')
  attention.follow('wsl:Ubuntu', wsl.client)
  wsl.push(turnEnd)
  assert.deepEqual(emitted, [
    {
      workspaceId: 'ws-1',
      agentId: 'agent-1',
      executionId: 's1',
      phase: 'idle',
      previousPhase: 'thinking',
      event: 'turn_completed',
      turnEnd: true,
      turnFailure: false,
      ts: 7,
      pendingWakeupAt: null,
      machineChat: { environmentId: 'env-wsl', title: 'Fix the parser' },
    },
  ])
})

test('one server is followed once, a new connection replaces the old, and a closed one is let go', async () => {
  const emitted: AgentPhaseEvent[] = []
  const attention = createMachineChatAttention({ emit: (event) => emitted.push(event) })
  const first = fakeServer('env-box')
  attention.follow('ssh:build-box', first.client)
  attention.follow('ssh:build-box', first.client)
  assert.equal(first.followers(), 1, 'the same client heard twice is followed once')
  const second = fakeServer('env-box')
  attention.follow('ssh:build-box', second.client)
  assert.equal(first.followers(), 0)
  assert.equal(second.followers(), 1)
  first.push(turnEnd)
  assert.equal(emitted.length, 0, 'nothing is heard from the connection that was replaced')
  second.close()
  await new Promise((resolve) => setTimeout(resolve, 0))
  assert.equal(second.followers(), 0)
  assert.equal(attention.followedCount(), 0)
})

test('a server that does not serve the chats, or does not say who it is, is not followed; close lets every one go', () => {
  const attention = createMachineChatAttention({ emit: () => undefined })
  const old = fakeServer('env-old', { serves: false })
  attention.follow('ssh:old-box', old.client)
  const unnamed = fakeServer('')
  attention.follow('ssh:unnamed', unnamed.client)
  assert.equal(attention.followedCount(), 0)
  const wsl = fakeServer('env-wsl')
  attention.follow('wsl:Ubuntu', wsl.client)
  attention.close()
  assert.equal(wsl.followers(), 0)
  attention.follow('wsl:Ubuntu', wsl.client)
  assert.equal(wsl.followers(), 0, 'nothing is followed once closed')
})

test('a push that is not a whole phase is dropped', () => {
  assert.equal(machineChatPhase(null, 'env'), null)
  assert.equal(machineChatPhase({ ...turnEnd, workspaceId: '' }, 'env'), null)
  assert.equal(machineChatPhase({ ...turnEnd, phase: 'dancing' }, 'env'), null)
  assert.equal(machineChatPhase({ ...turnEnd, previousPhase: 'dancing' }, 'env'), null)
  assert.deepEqual(machineChatPhase({ ...turnEnd, title: null }, 'env')?.machineChat, {
    environmentId: 'env',
    title: null,
  })
})
