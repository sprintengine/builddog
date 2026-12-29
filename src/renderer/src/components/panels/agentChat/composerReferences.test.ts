import { expect, test } from 'vitest'
import { WINDOW_STUDIO_ROUTE } from '../../../studio/environmentStudio'
import type { RemoteConversation } from '../../workspace/otherMachines/remoteSessionsModel'
import { chatReferenceRows, nameableChats, projectPullRequestRows } from './composerReferences'

const MACHINE = 'ssh:build-box'
const pr = (number: number) => ({
  url: `https://github.com/acme/app/pull/${number}`,
  number,
  title: `Change ${number}`,
  state: 'open' as const,
})
const row = (id: string, more: Partial<RemoteConversation> & { prs?: Record<string, number[]> } = {}) => {
  const { prs = {}, ...rest } = more
  return {
    key: id,
    route: WINDOW_STUDIO_ROUTE,
    environmentId: 'env-here',
    machineName: 'mac-mini',
    title: id,
    workspaceId: id,
    projectFolder: '/Users/dev/app',
    repository: null,
    stale: false,
    lastKnown: null,
    recencyAt: 0,
    agents: Object.entries(prs).map(([remoteAgentId, numbers]) => ({ remoteAgentId, pullRequests: numbers.map(pr) })),
    ...rest,
  } as unknown as RemoteConversation
}

const rows = [
  row('mine', { prs: { a: [3], b: [5] } }),
  row('older', { recencyAt: 1, prs: { a: [8, 3] } }),
  row('newer', { recencyAt: 2, projectFolder: '/Users/dev/other', prs: { a: [20] } }),
  row('there', { route: MACHINE, environmentId: 'env-there', machineName: 'build-box', recencyAt: 3 }),
  row('away', { route: MACHINE, environmentId: 'env-there', stale: true }),
]

test('a chat may name every chat on every machine, those that its agent can read first', () => {
  const ids = (route: string, chat: string) => nameableChats(rows, route, chat).map((entry) => entry.workspaceId)
  expect(ids(WINDOW_STUDIO_ROUTE, 'mine')).toEqual(['there', 'newer', 'older'])
  expect(ids(MACHINE, 'elsewhere')).toEqual(['there', 'newer', 'older', 'mine'])
  expect(ids(MACHINE, 'there')).toEqual(['newer', 'older', 'mine'])
  expect(chatReferenceRows(nameableChats(rows, WINDOW_STUDIO_ROUTE, 'mine'), WINDOW_STUDIO_ROUTE)[0]).toMatchObject({
    detail: 'build-box',
    markdown: '[there](builddog://chat/env-there/there)',
  })
})

test('a chat with no project says so, and not the name of the folder that the app made for it', () => {
  const root = '/Users/dev/.builddog/chats'
  const projectless = row('plan', { projectFolder: root, workspaceRoot: `${root}/2026-10-10-plan-3f9a2c1d` })
  expect(chatReferenceRows([projectless], WINDOW_STUDIO_ROUTE)[0]?.detail).toBe('No folder')
  expect(chatReferenceRows([row('mine')], WINDOW_STUDIO_ROUTE)[0]?.detail).toBe('app')
})

test("a chat's project lists its pull requests, the agent's own first and none of another project", () => {
  const listed = projectPullRequestRows(rows, WINDOW_STUDIO_ROUTE, { chatId: 'mine', agentId: 'a' })
  expect(listed.map((entry) => entry.label)).toEqual(['#3 Change 3', '#8 Change 8', '#5 Change 5'])
})
