import { afterEach, expect, test, vi } from 'vitest'

import { agentsAboveOnRoute } from './pairedSubagents'

// A sub-agent that a press names in a paired machine's chat: the window's list
// of that machine's chats leaves it out, so the machine itself is asked.

const world = vi.hoisted(() => ({
  children: {} as Record<string, { agentId: string }[]>,
  asked: [] as unknown[],
  stopped: 0,
  released: 0,
  away: false,
}))
vi.mock('./listedChatAgents', () => ({
  listedAgentsOfChat: (_route: string, chatId: string) =>
    chatId === 'c-far' ? [{ agentId: 'lead', name: 'Lead' }] : [],
}))
vi.mock('../../panels/agentChat/paneChat', () => ({ machineNameOfRoute: () => 'build-box' }))
vi.mock('../../../studio/environmentStudio', () => ({
  holdEnvironmentStudio: () => ({
    release: () => void world.released++,
    client: world.away
      ? Promise.reject(new Error('away'))
      : Promise.resolve({
          subscribe: (
            topic: string,
            params: { key: { workspaceId: string; agentId: string } },
            on: { onPayload(payload: unknown): void },
          ) => {
            world.asked.push([topic, params.key])
            on.onPayload({ type: 'subagents', key: params.key, subagents: world.children[params.key.agentId] ?? [] })
            return () => void world.stopped++
          },
        }),
  }),
}))

afterEach(() => {
  Object.assign(world, { children: {}, asked: [], stopped: 0, released: 0, away: false })
})

test('the machine is asked for the agents above one, and let go of after it', async () => {
  world.children = { lead: [{ agentId: 'thread' }], thread: [{ agentId: 'helper' }] }
  expect(await agentsAboveOnRoute('tailnet:b', 'c-far', 'helper')).toEqual(['lead', 'thread'])
  expect(world.asked).toEqual([
    ['conversation.subagents', { workspaceId: 'c-far', agentId: 'lead' }],
    ['conversation.subagents', { workspaceId: 'c-far', agentId: 'thread' }],
  ])
  expect([world.stopped, world.released]).toEqual([2, 1])
})

test('an agent that the machine lists needs no asking, and one of a machine that is away is not found', async () => {
  expect(await agentsAboveOnRoute('tailnet:b', 'c-far', 'lead')).toEqual([])
  expect(await agentsAboveOnRoute('tailnet:b', 'c-other', 'thread')).toBeNull()
  expect(world.released).toBe(0)
  world.away = true
  expect(await agentsAboveOnRoute('tailnet:b', 'c-far', 'thread')).toBeNull()
  expect(world.released).toBe(1)
})
