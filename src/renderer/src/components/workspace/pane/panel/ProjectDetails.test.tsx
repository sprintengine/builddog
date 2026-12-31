// @vitest-environment jsdom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'

import type { ConversationSubagent } from '../../../../../../../packages/conversation-protocol/src/public'
import type { StudioArtifact } from '../../../../../../../packages/studio-protocol/src/public'
import type { ConversationTransport } from '../../../panels/agentChat/conversationTransport'

// The home page of a project's Work tab, from what its chat follows: the threads by what the person
// has to do, what they made, and where each of them goes.

vi.mock('../../../panels/agentChat/artifacts/ArtifactBody', () => ({
  ArtifactBody: ({ title }: { title: string }) => {
    bodies.push(title)
    return null
  },
}))
vi.mock('../../PullRequestMark', () => ({ openPullRequestExternally: (url: string) => opened.push(url) }))
vi.mock('../../../projects/projectsModel', () => ({
  useChatProject: () => project,
  useProjectAround: () => project,
  targetOfProject: ({ route }: { route: string }) => ({ route, name: 'mac-mini' }),
}))
const machine = vi.hoisted(() => ({ managed: null as unknown }))
vi.mock('../../../../studio/machineManagedPolicy', () => ({ useMachineManagedPolicy: () => machine.managed }))
vi.mock('../../../../studio/projects', () => ({
  projectsApi: { pauseRoutine: vi.fn(async () => ({})), removeRoutine: vi.fn(async () => ({})) },
}))

const routine = {
  id: 'prs',
  title: 'Check the open pull requests',
  about: 'Look at what is open.',
  schedule: { cron: '0 9 * * 1-5', timezone: 'Europe/London' },
  pausedAt: null,
  nextAt: null,
  lastRun: null,
}
const kept = {
  id: 'p1',
  route: 'direct:mac-mini',
  name: 'Storefront',
  glyph: 'chart',
  hue: 20,
  repositories: ['/Users/dev/acme/storefront'],
  lastKnown: null as unknown,
}
let project: typeof kept & { routines?: unknown[] } = kept

const opened: string[] = []
/** Every time that an artifact's body was drawn. */
const bodies: string[] = []
const { ProjectDetails } = await import('./ProjectDetails')
const { ProjectCounts, useProjectCounts } = await import('../../../panels/agentChat/projectCounts')
const { useFollowProjectThreads } = await import('../../../panels/agentChat/projectThreads')
const { projectsApi } = await import('../../../../studio/projects')
const { ConfirmDialogProvider } = await import('../../../ui')
const { NO_FAMILY } = await import('../../../panels/agentChat/subagentFamilyMember')
const { readSubagentViews, resetSubagentViews } = await import('../../../panels/agentChat/subagentViewStack')

const thread = (agentId: string, title: string, over: Partial<ConversationSubagent>): ConversationSubagent => ({
  workspaceId: 'w',
  agentId,
  title,
  providerId: 'codex',
  modelId: 'm',
  readOnly: false,
  status: 'working',
  task: title,
  startedAt: 1,
  ...over,
})
const THREADS = [
  thread('ask', 'Choose a provider', { status: 'needs_input', waitingFor: 'Which provider?' }),
  thread('tax', 'Fix tax', { tasks: { done: 3, total: 5, current: 'Run the tests' } }),
  thread('returns', 'Write the returns page', {
    status: 'completed',
    endedAt: 4,
    pullRequests: [{ number: 7, state: 'open', url: 'https://example.com/7', title: 'Add a returns page' }],
  }),
  thread('old', 'Rename a file', { status: 'completed', endedAt: 2 }),
]
const page: StudioArtifact = { id: 'plan', title: 'Launch plan', format: 'document', versions: [{ version: 2, at: 1 }] }

const followed: unknown[] = []
/** What the project's server says of its threads; null while it says nothing. */
let said: ConversationSubagent[] | null = THREADS
let say: (threads: ConversationSubagent[]) => void = () => undefined
/** Answers the one read of the artifact, which every test here shares. */
let answerRead: (read: unknown) => void = () => undefined
const transport = {
  services: {
    followPush: (input: { params: unknown; onPayload: (frame: unknown) => void }) => {
      followed.push(input.params)
      if (said) input.onPayload({ subagents: said })
      say = (threads) => input.onPayload({ subagents: threads })
      return () => undefined
    },
  },
  followArtifacts: ({ key }: { key: { agentId: string } }, follower: { onArtifacts: (list: unknown) => void }) => {
    follower.onArtifacts(key.agentId === 'main' ? [page] : [])
    return () => undefined
  },
  readArtifact: () => new Promise((resolve) => (answerRead = resolve)),
} as unknown as ConversationTransport

function Project() {
  useFollowProjectThreads({
    on: true,
    workspaceId: 'w',
    agentId: 'main',
    chatId: 'chat-there',
    workspaceRoot: '/Users/dev/acme',
    transport,
    personAt: 10,
  })
  return (
    <>
      <ProjectCounts workspaceId="w" counts={useProjectCounts('w', 'main')} />
      <ProjectDetails workspaceId="w" rootAgentId="main" machine={null} family={NO_FAMILY} />
    </>
  )
}

let root: Root
const draw = () =>
  act(() =>
    root.render(
      <ConfirmDialogProvider>
        <Project />
      </ConfirmDialogProvider>,
    ),
  )
let place: HTMLElement
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  place = document.body.appendChild(document.createElement('div'))
  root = createRoot(place)
  draw()
})
afterEach(() => {
  act(() => root.unmount())
  place.remove()
  resetSubagentViews()
  opened.length = 0
  bodies.length = 0
  project = kept
  followed.length = 0
  said = THREADS
  vi.unstubAllGlobals()
})
const group = (name: string) => place.querySelector(`[data-project-group="${name}"]`)?.textContent
const press = (words: string) =>
  act(() => [...place.querySelectorAll('button')].find((button) => button.textContent?.startsWith(words))!.click())

test('the threads stand by what the person has to do, and each that is not done says where it is', () => {
  // Asked of the chat's own server, by its id there.
  expect(followed).toEqual([{ key: { workspaceId: 'chat-there', agentId: 'main' } }])
  expect(place.textContent).toContain('Storefrontstorefront')
  expect(group('waiting')).toBe('Waiting on youChoose a providerWhich provider?')
  expect(group('working')).toBe('WorkingFix taxRun the tests · 3 of 5')
  expect(group('review')).toBe('Ready to reviewWrite the returns page')
  expect(group('done')).toBe('Done · 1')
  press('Done · 1')
  expect(group('done')).toContain('Rename a file')
  // An artifact is its picture, with no words under it.
  const tile = place.querySelector('[data-work-artifact="plan"]')
  expect(tile?.textContent).toBe('')
  expect(tile?.getAttribute('aria-label')).toContain('Launch plan')
})

test('a thread opens, another takes its place, and a pull request opens in the browser', () => {
  press('Fix tax')
  press('Choose a provider')
  expect(readSubagentViews('w', 'main')).toEqual([{ kind: 'chat', agentId: 'ask', label: 'Choose a provider' }])
  act(() => place.querySelector<HTMLElement>('[aria-label="Add a returns page. Pull request open"]')!.click())
  expect(opened).toEqual(['https://example.com/7'])
})

test('while the home page is not there, counts above the message box say how much there is', () => {
  const counts = [...place.querySelectorAll('[data-project-count]')]
  expect(counts.map((count) => count.textContent)).toEqual(['1 question', '1 working', '1 to review', '1 artifact'])
  expect(counts[0]!.getAttribute('data-attention')).toBe('warn')
})

const doneRow = (over: Partial<ConversationSubagent>) => {
  act(() => say([thread('old', 'Rename a file', { status: 'completed', endedAt: 2, ...over })]))
  press('Done · 1')
  return place.querySelector('[data-project-thread="old"]')!
}
const pull = (number: number, state: 'open' | 'merged' | 'closed') => ({
  number,
  state,
  url: `https://example.com/${number}`,
  title: `Change ${number}`,
})

test('a thread that is done is one line, and its pull request is told by its shape and its name', () => {
  const merged = doneRow({ pullRequests: [pull(1, 'merged')] })
  expect(merged.textContent).toBe('Rename a file')
  expect(merged.querySelector('[data-panel-row]')!.getAttribute('aria-label')).toBe(
    'Open Rename a file. Pull request merged',
  )
  const shape = () => place.querySelector('[data-thread-pull-request] svg')!.innerHTML
  const landed = shape()
  act(() => say([thread('old', 'Rename a file', { status: 'completed', pullRequests: [pull(1, 'closed')] })]))
  expect(shape()).not.toBe(landed)
  expect(place.querySelector('[data-thread-pull-request]')!.getAttribute('aria-label')).toBe(
    'Change 1. Pull request closed without merging',
  )
})

test('several pull requests are one glyph, which lists them all', async () => {
  const row = doneRow({ pullRequests: [pull(3, 'merged'), pull(2, 'closed')] })
  expect(row.querySelectorAll('[data-thread-pull-request]')).toHaveLength(1)
  await act(async () => row.querySelector<HTMLElement>('[data-thread-pull-request]')!.click())
  const items = [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')]
  expect(items.map((item) => item.textContent)).toEqual([
    expect.stringContaining('Change 3'),
    expect.stringContaining('Change 2'),
  ])
  await act(async () => items[1]!.click())
  expect(opened).toEqual(['https://example.com/2'])
})

test('one that was stopped, or that an error stopped, says so under its name', () => {
  expect(doneRow({ status: 'stopped' }).textContent).toBe('Rename a fileStopped')
  act(() => say([thread('old', 'Rename a file', { status: 'failed' })]))
  expect(group('waiting')).toContain('Stopped by an error')
})

const choose = async (words: string) => {
  const find = (selector: string) =>
    [...document.querySelectorAll<HTMLElement>(selector)].find((each) => each.textContent === words)
  await act(async () => (find('[role="menuitem"]') ?? find('button'))!.click())
}
const openMenu = () =>
  act(() => place.querySelector<HTMLElement>('[aria-label="Actions for Check the open pull requests"]')!.click())

test('a project’s routines say when they run, and are paused and deleted there', async () => {
  expect(place.querySelector('[data-project-routines]')).toBeNull()
  project = { ...kept, routines: [routine] }
  draw()
  expect(place.querySelector('[data-project-routine="prs"]')!.textContent).toMatch(/pull requests.*9/u)
  openMenu()
  await choose('Pause')
  const there = { route: 'direct:mac-mini', name: 'mac-mini' }
  expect(projectsApi.pauseRoutine).toHaveBeenCalledWith(there, 'p1', 'prs', true)

  project = { ...kept, routines: [{ ...routine, pausedAt: 5, lastRun: { at: 1, ok: false, message: 'No agent' } }] }
  draw()
  expect(place.querySelector('[data-project-routine="prs"]')!.textContent).toContain('Paused')
  openMenu()
  await choose('Resume')
  expect(projectsApi.pauseRoutine).toHaveBeenLastCalledWith(there, 'p1', 'prs', false)

  openMenu()
  await choose('Delete')
  // Asked first: nothing is deleted by the menu alone.
  expect(projectsApi.removeRoutine).not.toHaveBeenCalled()
  await choose('Delete')
  expect(projectsApi.removeRoutine).toHaveBeenCalledWith(there, 'p1', 'prs')
})

test('where that machine’s policy lets nothing run at a set time, the routines stay with one line that says why', async () => {
  machine.managed = {
    policy: { version: 1, organization: 'Acme', limits: { schedules: { enabled: false } } },
    organization: 'Acme',
    supportUrl: null,
  }
  project = { ...kept, routines: [routine, { ...routine, id: 'paused', pausedAt: 5 }] }
  draw()
  machine.managed = null
  const section = place.querySelector('[data-project-routines]')!
  expect(section.textContent!.split('Acme doesn’t let agents start work at a set time')).toHaveLength(2)
  expect(section.querySelectorAll('[data-project-routine]')).toHaveLength(2)
  const items = () => [...document.querySelectorAll('[role="menuitem"]')].map((item) => item.textContent)
  act(() => section.querySelectorAll('button')[1]!.click())
  expect(items()).toEqual(['Delete'])
})

test('two repositories with one folder name are told apart', () => {
  project = { ...kept, repositories: ['/Users/dev/shop/api', '/Users/dev/admin/api', '/Users/dev/site'] }
  draw()
  expect(place.textContent).toContain('shop/api, admin/api, site')
})

test('a routine that waits says so, and one on a machine that is away offers nothing to do', () => {
  project = { ...kept, routines: [{ ...routine, waiting: true, nextAt: 9 }], lastKnown: { reason: 'away' } }
  draw()
  const row = place.querySelector('[data-project-routine="prs"]')!
  expect(row.textContent).toContain('Starts when the chat is free')
  expect(row.querySelector('button')).toBeNull()
})

test('there are no threads only once the project’s server says so, and not while its machine is away', () => {
  const drawn = (subagents: ConversationSubagent[] | null) => {
    act(() => root.unmount())
    root = createRoot(place)
    said = subagents
    draw()
    return place.querySelector('[data-project-threads]')!.textContent
  }
  expect(drawn(null)).toBe('')
  expect(drawn([])).toContain('No threads yet')
})

test('a step that a thread takes does not draw the artifacts again', async () => {
  await act(async () => answerRead({ ok: true, read: { content: '# The plan' } }))
  expect(bodies).toEqual(['Launch plan'])
  for (const done of [4, 5])
    act(() => say([thread('tax', 'Fix tax', { tasks: { done, total: 5, current: `Step ${done}` } })]))
  expect(group('working')).toContain('Step 5')
  expect(bodies).toEqual(['Launch plan'])
})
