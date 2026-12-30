import { expect, test } from 'vitest'

import { agentsAbove, findAgentsAbove } from './subagentPath'

const under = (agentId: string) => ({ subagentOf: { agentId } })

test('the agents above one are read off its chat’s records, the chat’s own first', () => {
  const agents = { lead: {}, thread: under('lead'), helper: under('thread'), orphan: under('gone') }
  expect(agentsAbove(agents, 'lead')).toEqual([])
  expect(agentsAbove(agents, 'helper')).toEqual(['lead', 'thread'])
  expect(agentsAbove(agents, 'orphan')).toBeNull()
  expect(agentsAbove(agents, 'nobody')).toBeNull()
  expect(agentsAbove({ a: under('b'), b: under('a') }, 'a')).toBeNull()
})

test('another server is asked one level at a time, and a thread on a third machine is not gone into', async () => {
  const asked: string[] = []
  const elsewhere = { environmentId: 'env-b', chatId: 'c', machine: 'build-box' }
  const children: Record<string, { agentId: string; elsewhere?: typeof elsewhere }[]> = {
    lead: [{ agentId: 'thread' }, { agentId: 'far', elsewhere }],
    thread: [{ agentId: 'helper' }],
    helper: [{ agentId: 'thread' }],
  }
  const find = (agentId: string) =>
    findAgentsAbove(['lead', 'second'], async (id) => (asked.push(id), children[id] ?? []), agentId)
  expect(await find('second')).toEqual([])
  expect(asked).toEqual([])
  expect(await find('helper')).toEqual(['lead', 'thread'])
  expect(await find('far')).toBeNull()
  expect(await find('nobody')).toBeNull()
  expect(asked).not.toContain('far')
})
