import { expect, test } from 'vitest'

import type { ConversationSubagent } from '../../../packages/conversation-protocol/src/public'
import { groupProjectThreads, projectThreadGroup, projectThreadLine } from './projectThreads'

const thread = (over: Partial<ConversationSubagent> = {}): ConversationSubagent => ({
  workspaceId: 'w',
  agentId: 'a',
  title: 'Fix tax on gift cards',
  providerId: 'codex',
  modelId: 'm',
  readOnly: false,
  status: 'working',
  task: 'Fix it',
  startedAt: 1,
  ...over,
})
const pullRequest = { number: 12, state: 'open' as const, url: 'https://example.com/12', title: 'Fix the tax' }

test('a thread stands with what the person has to do about it', () => {
  expect(projectThreadGroup(thread({ status: 'needs_input' }))).toBe('waiting')
  expect(projectThreadGroup(thread({ status: 'failed', failure: { kind: 'auth_expired', retryable: false } }))).toBe(
    'waiting',
  )
  for (const status of ['queued', 'starting', 'working'] as const)
    expect(projectThreadGroup(thread({ status, pullRequests: [pullRequest] }))).toBe('working')
  expect(projectThreadGroup(thread({ status: 'completed', pullRequests: [pullRequest] }))).toBe('review')
  expect(projectThreadGroup(thread({ status: 'completed', pullRequests: [{ ...pullRequest, state: 'merged' }] }))).toBe(
    'done',
  )
  expect(projectThreadGroup(thread({ status: 'stopped' }))).toBe('done')
})

test('one that made an artifact is to be looked at until the person has written since', () => {
  const done = thread({ status: 'completed' })
  expect(projectThreadGroup(done, { artifactAt: 20, personAt: 10 })).toBe('review')
  expect(projectThreadGroup(done, { artifactAt: 20, personAt: 30 })).toBe('done')
  expect(projectThreadLine(done, { artifactAt: 20, personAt: 10 })).toBe('Made something for you to look at')
})

test('its line is its question, its step or its pull request', () => {
  expect(projectThreadLine(thread({ status: 'needs_input', waitingFor: 'Which provider?' }))).toBe('Which provider?')
  expect(projectThreadLine(thread({ tasks: { done: 3, total: 5, current: 'Run the tests' } }))).toBe(
    'Run the tests · 3 of 5',
  )
  expect(projectThreadLine(thread())).toBe('Working')
  expect(projectThreadLine(thread({ status: 'queued' }))).toBe('Starts when another one is done')
  const review = (watch?: object) =>
    projectThreadLine(
      thread({ status: 'completed', pullRequests: [{ ...pullRequest, ...(watch ? { watch } : {}) } as never] }),
    )
  expect(review()).toBe('Pull request open')
  expect(review({ since: 1, waitingOn: 'review' })).toBe('Pull request open, checks passed')
  expect(review({ since: 1, waitingOn: 'checks-failed', failedChecks: 2 })).toBe('Pull request open, 2 checks failed')
  expect(projectThreadLine(thread({ status: 'failed', error: 'x' }))).toBe('Stopped by an error')
})

test('within a group the one that moved last is first', () => {
  const groups = groupProjectThreads([
    thread({ agentId: 'old', status: 'completed', endedAt: 5 }),
    thread({ agentId: 'new', status: 'completed', endedAt: 9 }),
    thread({ agentId: 'busy' }),
  ])
  expect(groups.done.map((each) => each.agentId)).toEqual(['new', 'old'])
  expect(groups.working.map((each) => each.agentId)).toEqual(['busy'])
})
