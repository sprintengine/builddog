// @vitest-environment jsdom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'

import type { ConversationSubagent } from '../../../../../../../packages/conversation-protocol/src/public'
import type { StudioArtifact } from '../../../../../../../packages/studio-protocol/src/public'
import type { ConversationTransport } from '../../../panels/agentChat/conversationTransport'

// A project's card, from what its chat follows: the threads by what the person
// has to do, what they made, and where each of them goes.

vi.mock('../../../panels/agentChat/artifacts/ArtifactBody', () => ({ ArtifactBody: () => null }))
vi.mock('../../PullRequestMark', () => ({ openPullRequestExternally: (url: string) => opened.push(url) }))
vi.mock('../../../projects/projectsModel', () => ({
  useChatProject: () => ({ name: 'Storefront', glyph: 'chart', hue: 20, repositories: ['/Users/dev/acme/storefront'] }),
}))

const opened: string[] = []
const { ProjectDetails } = await import('./ProjectDetails')
const { ProjectCounts, useProjectCounts } = await import('../../../panels/agentChat/projectCounts')
const { useFollowProjectThreads } = await import('../../../panels/agentChat/projectThreads')
const { NO_FAMILY } = await import('../../../panels/agentChat/subagentFamily')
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
const transport = {
  services: {
    followPush: (input: { params: unknown; onPayload: (frame: unknown) => void }) => {
      followed.push(input.params)
      input.onPayload({ subagents: THREADS })
      return () => undefined
    },
  },
  followArtifacts: ({ key }: { key: { agentId: string } }, follower: { onArtifacts: (list: unknown) => void }) => {
    follower.onArtifacts(key.agentId === 'main' ? [page] : [])
    return () => undefined
  },
  readArtifact: () => new Promise(() => undefined),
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
      <ProjectDetails
        workspaceId="w"
        rootAgentId="main"
        name="chat"
        machine={null}
        family={NO_FAMILY}
        threadsRef={null}
      />
    </>
  )
}

let root: Root
let place: HTMLElement
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  place = document.body.appendChild(document.createElement('div'))
  root = createRoot(place)
  act(() => root.render(<Project />))
})
afterEach(() => {
  act(() => root.unmount())
  place.remove()
  resetSubagentViews()
  opened.length = 0
  followed.length = 0
  vi.unstubAllGlobals()
})
const group = (name: string) => place.querySelector(`[data-project-group="${name}"]`)?.textContent
const press = (words: string) =>
  act(() => [...place.querySelectorAll('button')].find((button) => button.textContent?.startsWith(words))!.click())

test('the threads stand by what the person has to do, each with one line of where it is', () => {
  // Asked of the chat's own server, by its id there.
  expect(followed).toEqual([{ key: { workspaceId: 'chat-there', agentId: 'main' } }])
  expect(place.textContent).toContain('Storefrontstorefront')
  expect(group('waiting')).toBe('Waiting on youChoose a providerWhich provider?')
  expect(group('working')).toBe('WorkingFix taxRun the tests · 3 of 5')
  expect(group('review')).toBe('Ready to reviewWrite the returns pagePull request openAdd a returns page')
  expect(group('done')).toBe('Done · 1')
  press('Done · 1')
  expect(group('done')).toContain('Rename a file')
  expect(place.querySelector('[data-project-artifact="plan"]')?.textContent).toBe('Launch planVersion 2')
})

test('a thread opens beside the chat, another takes its place, and a pull request opens in the browser', () => {
  press('Fix tax')
  press('Choose a provider')
  expect(readSubagentViews('w', 'main')).toEqual([{ kind: 'chat', agentId: 'ask', label: 'Choose a provider' }])
  press('Add a returns page')
  expect(opened).toEqual(['https://example.com/7'])
})

test('while the card is not there, counts above the message box say how much there is', () => {
  const counts = [...place.querySelectorAll('[data-project-count]')]
  expect(counts.map((count) => count.textContent)).toEqual(['1 question', '1 working', '1 to review', '1 artifact'])
  expect(counts[0]!.getAttribute('data-attention')).toBe('warn')
})
