import { expect, test } from 'vitest'

import type { ConversationSubagent } from '../../../packages/conversation-protocol/src/public'
import type { TranscriptEntry } from '../../../packages/conversation-timeline/src/public'
import type { StudioArtifact } from '../../../packages/studio-protocol/src/public'
import { agentMessageHeading } from '../agent-message-heading'
import {
  groupProjectThreads,
  lastPersonAt,
  projectCountsOf,
  projectNow,
  projectOfThreadElsewhere,
  projectThreadGroup,
  projectThreadLine,
  threadsElsewhereOf,
  isThreadElsewhere,
} from './projectThreads'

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
  const broken = thread({ status: 'failed', pullRequests: [pullRequest] })
  expect(projectThreadGroup(broken)).toBe('waiting')
  expect(projectThreadLine(broken)).toBe('Stopped by an error')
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
    thread({ agentId: 'next', status: 'queued', startedAt: 7 }),
    thread({ agentId: 'after', status: 'queued', startedAt: 8 }),
    thread({ agentId: 'busy' }),
  ])
  expect(groups.done.map((each) => each.agentId)).toEqual(['new', 'old'])
  expect(groups.working.map((each) => each.agentId)).toEqual(['busy', 'next', 'after'])
})

test('a project says what its chats made, newest first, and counts what goes on', () => {
  const artifact = (id: string, at: number): StudioArtifact => ({
    id,
    title: id,
    format: 'page',
    versions: [{ version: 1, at }],
  })
  const saved: Record<string, StudioArtifact[]> = { main: [artifact('plan', 5)], pay: [artifact('checkout', 9)] }
  const now = projectNow({
    agentId: 'main',
    threads: [
      thread({ agentId: 'pay', title: 'Redesign', status: 'completed' }),
      thread({ agentId: 'ask', status: 'needs_input', providerId: 'claude-agent' }),
      thread({ agentId: 'busy' }),
      thread({ agentId: 'over', status: 'completed' }),
    ],
    savedBy: (id) => saved[id],
    personAt: 7,
  })
  expect(now.artifacts.map((made) => [made.artifact.id, made.agentId, made.thread])).toEqual([
    ['checkout', 'pay', 'Redesign'],
    ['plan', 'main', null],
  ])
  expect(projectCountsOf(now)).toEqual([
    { id: 'waiting', label: '1 question', providerId: 'claude-agent' },
    { id: 'working', label: '1 working', providerId: 'codex' },
    { id: 'review', label: '1 to review', providerId: 'codex' },
    { id: 'artifacts', label: '2 artifacts' },
  ])
  const quiet = projectNow({ agentId: 'main', threads: [], savedBy: () => null, personAt: null })
  expect(projectCountsOf(quiet)).toEqual([])
  // With routines alone there is still a way to the details, and beside other counts they are not said.
  expect(projectCountsOf(quiet, 2)).toEqual([{ id: 'routines', label: '2 routines' }])
  expect(projectCountsOf(now, 2)).toEqual(projectCountsOf(now))
})

test('the person last wrote at their own last message, not at one that BuildDog sent', () => {
  const entries = [
    { kind: 'user', createdAt: 3, text: 'Fix it' },
    { kind: 'user', createdAt: 8, text: 'A thread is done', origin: { kind: 'studio', reason: 'agent-notice' } },
  ] as TranscriptEntry[]
  expect(lastPersonAt(entries)).toBe(3)
  const agents = { kind: 'user', createdAt: 9, text: `${agentMessageHeading('"Plan"')}\n\nDone` } as TranscriptEntry
  expect(lastPersonAt([...entries, agents])).toBe(3)
  expect(lastPersonAt([])).toBeNull()
  // Not among the messages that are read: it was before the first of them.
  expect(lastPersonAt(entries.slice(1))).toBeNull()
  expect(lastPersonAt(entries.slice(1), true)).toBe(8)
})

test('one on another machine says which, and that it is old news while that machine is away', () => {
  const elsewhere = { environmentId: 'env-box', chatId: 'far', machine: 'build-box' }
  const asks = thread({ status: 'needs_input', waitingFor: 'Which provider?', elsewhere })
  expect(projectThreadLine(asks)).toBe('build-box · Which provider?')
  expect(projectThreadGroup(asks)).toBe('waiting')
  expect(projectThreadLine(thread({ elsewhere: { ...elsewhere, away: true } }))).toBe(
    "Can't reach build-box right now. Last seen: Working",
  )
})

test('a chat of another machine is found in the project whose thread it is', () => {
  const project = {
    chatId: 'home',
    agentId: 'lead',
    threadsElsewhere: [
      { environmentId: 'env-box', chatId: 'far', agentId: 'builder' },
      // It waits its turn, or its chat is being made, so its agent is all that is known.
      { environmentId: 'env-box', chatId: '', agentId: 'next' },
    ],
  }
  const threads = threadsElsewhereOf([project, {}])
  expect(isThreadElsewhere(threads, 'env-box', 'far', [])).toBe(true)
  // Its machine lists the chat a moment before the project hears its id.
  expect(isThreadElsewhere(threads, 'env-box', 'just-made', ['next'])).toBe(true)
  expect(
    projectOfThreadElsewhere([project], { environmentId: 'env-box', chatId: 'just-made', agentId: 'next' }),
  ).toEqual({ project, agentId: 'next' })
  expect(isThreadElsewhere(threads, 'env-box', 'other', ['someone'])).toBe(false)
  expect(isThreadElsewhere(threads, 'env-air', 'far', ['next'])).toBe(false)
  expect(isThreadElsewhere(threads, null, 'far', ['next'])).toBe(false)
  expect(projectOfThreadElsewhere([project], { environmentId: 'env-box', chatId: 'far' })).toEqual({
    project,
    agentId: 'builder',
  })
  // Two machines may give two chats one id.
  expect(projectOfThreadElsewhere([project], { environmentId: 'env-air', chatId: 'far' })).toBeNull()
  // An old link names no machine.
  expect(projectOfThreadElsewhere([project], { environmentId: null, chatId: 'far' })?.agentId).toBe('builder')
  expect(
    projectOfThreadElsewhere([{ ...project, chatId: undefined }], { environmentId: null, chatId: 'far' }),
  ).toBeNull()
})
