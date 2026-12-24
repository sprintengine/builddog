import { expect, test } from 'vitest'

import { retireDogChat } from './retired-dog-chat'

test("Dog's old chat loses his mark and is settled once, and no other chat is touched", () => {
  const records: Parameters<typeof retireDogChat>[0]['records'] extends () => readonly (infer R)[] ? R[] : never = [
    { id: 'w-dog', agents: { d: { dog: true }, helper: {} } },
    { id: 'w-put-away', settledAt: 5, agents: { d: { dog: true } } },
    { id: 'w-app', agents: { a: {} } },
  ]
  const settled: string[] = []
  const unmarked: string[] = []
  const start = () =>
    retireDogChat({
      records: () => records,
      unmark: ({ workspaceId, agentId }) => {
        unmarked.push(`${workspaceId}/${agentId}`)
        delete records.find((record) => record.id === workspaceId)!.agents![agentId]!.dog
      },
      settle: (workspaceId) => settled.push(workspaceId),
    })
  start()
  expect(unmarked).toEqual(['w-dog/d', 'w-put-away/d'])
  expect(settled).toEqual(['w-dog'])
  // The person brought it back, and the next start leaves it where they put it.
  start()
  expect(settled).toEqual(['w-dog'])
})
