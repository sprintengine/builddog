// @vitest-environment jsdom
import React, { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'

import type { ConversationWorkflow } from '../../../../../shared/conversation-runtime'
import type { TranscriptEntry } from './conversationProjection'
import { ConversationLinkProvider } from './conversationLinks'
import { usePublishChatWorkflows, WorkflowBoardContent, WorkflowRow, type ChatWorkflows } from './workflowBoard'

// The chat view publishes its workflows by its view key; this stands in for it.
function ChatWorkflowsProvider({ value, children }: { value: ChatWorkflows; children: React.ReactNode }) {
  usePublishChatWorkflows('view-1', value)
  return (
    <ConversationLinkProvider workspaceId="ws-1" cwd="/repo" workspaceRoot="/repo" viewKey="view-1">
      {children}
    </ConversationLinkProvider>
  )
}

let root: Root
let host: HTMLDivElement

beforeEach(() => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
})

afterEach(() => {
  act(() => root.unmount())
  host.remove()
  document.body.innerHTML = ''
})

const workflow: ConversationWorkflow = {
  taskId: 'task_flow',
  toolUseId: 'toolu_flow',
  name: 'build-items',
  description: 'Build the items as reviewed pull requests',
  status: 'running',
  startedAt: Date.now() - 60_000,
  usage: { totalTokens: 2_400_000, toolUses: 40, durationMs: 60_000 },
  phases: [
    { index: 1, title: 'Build' },
    { index: 2, title: 'Final' },
  ],
  agents: [
    { index: 0, laneId: 'workflow:task_flow:0', label: 'item-a', state: 'done', phaseIndex: 1, durationMs: 5_000 },
    {
      index: 1,
      laneId: 'workflow:task_flow:1',
      label: 'item-b',
      state: 'running',
      phaseIndex: 1,
      startedAt: Date.now() - 10_000,
      lastStep: 'Bash: gh pr checks 793',
      model: 'opus',
    },
    { index: 2, laneId: 'workflow:task_flow:2', label: 'item-c', state: 'queued', phaseIndex: 1 },
  ],
  agentsReported: true,
}

// The lanes the chat holds for its agents: the done one's answer, and an agent
// the running one started.
const entries: TranscriptEntry[] = [
  {
    kind: 'tool',
    id: 'toolu_flow',
    turnId: 't1',
    name: 'Workflow',
    status: 'done',
    children: [
      {
        kind: 'tool',
        id: 'workflow:task_flow:0',
        turnId: 't1',
        name: 'Agent',
        status: 'done',
        subagentLane: true,
        output: 'Merged pull request 811 into the branch.',
      },
      {
        kind: 'tool',
        id: 'workflow:task_flow:1',
        turnId: 't1',
        name: 'Agent',
        status: 'running',
        subagentLane: true,
        children: [
          {
            kind: 'tool',
            id: 'toolu_kid',
            turnId: 't1',
            name: 'Agent',
            status: 'running',
            subagentLane: true,
            input: { description: 'Review the diff' },
          },
        ],
      },
    ],
  } as TranscriptEntry,
]

function render(onOpenAgent = vi.fn(), onBack = vi.fn(), shown = workflow) {
  act(() =>
    root.render(
      <WorkflowBoardContent
        workflow={shown}
        entries={entries}
        cli="claude-code"
        workspaceId="ws-1"
        owner="agent-1"
        onBack={onBack}
        onOpenAgent={onOpenAgent}
      />,
    ),
  )
  return { onOpenAgent, onBack }
}

const column = (name: string) => host.querySelector<HTMLElement>(`section[aria-label="${name}"]`)!

test('the board has its header and three columns: queued with the phases not reached, running, and done', () => {
  render()
  expect(host.textContent).toContain('build-items')
  expect(host.textContent).toContain('Build the items as reviewed pull requests')
  expect(host.textContent).toContain('1 of 3 done · 1 running · 1 queued')
  expect(host.querySelector('[data-phase-mark="current"]')?.textContent).toBe('Build')
  // Each column's title is a heading, so heading navigation finds the three columns.
  expect(Array.from(host.querySelectorAll('section h3'), (heading) => heading.textContent)).toEqual([
    'Queued',
    'Running',
    'Done',
  ])
  expect(column('Queued').textContent).toContain('item-c')
  expect(column('Running').textContent).toContain('Bash: gh pr checks 793')
  expect(column('Done').textContent).toContain('Merged pull request 811 into the branch.')
  // Final has no agent yet: it waits in the first column.
  expect(column('Queued').querySelector('[data-workflow-phase-ahead]')?.textContent).toBe('Final')
  expect(host.querySelectorAll('[data-workflow-bar] .stacked-progress-pulse')).toHaveLength(1)
})

test('a card opens a pop-out beside it whose agents open as chats; Esc closes it, and then goes back', () => {
  const { onOpenAgent, onBack } = render()
  const running = column('Running').querySelector<HTMLButtonElement>('[data-workflow-card]')!
  act(() => running.click())
  // The chosen card keeps the workflow's sand edge on the shared task card.
  expect(running.getAttribute('aria-pressed')).toBe('true')
  expect(running.style.getPropertyValue('--task-card-shadow')).toContain('color-mix')
  const popout = host.querySelector<HTMLElement>('[data-workflow-popout]')!
  expect(popout.textContent).toContain('Bash: gh pr checks 793')
  const agents = popout.querySelectorAll<HTMLButtonElement>('[data-workflow-agent]')
  expect(agents).toHaveLength(2)
  act(() => agents[1].click())
  expect(onOpenAgent).toHaveBeenCalledWith('toolu_kid', 'Review the diff')
  act(() => agents[0].click())
  expect(onOpenAgent).toHaveBeenCalledWith('workflow:task_flow:1', 'item-b')

  act(() => document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })))
  expect(host.querySelector('[data-workflow-popout]')).toBeNull()
  expect(onBack).not.toHaveBeenCalled()
  act(() => document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })))
  expect(onBack).toHaveBeenCalled()
})

test('a pop-out stays where it opened when its agent finishes and its card moves to another column', () => {
  // The board spans 0–1000; every card on the page is at 400–700, and one taken off it is nowhere.
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
    if (!this.isConnected) return new DOMRect()
    return this.hasAttribute('data-workflow-card') ? new DOMRect(400, 50, 300, 80) : new DOMRect(0, 0, 1000, 800)
  })
  render()
  act(() => column('Running').querySelector<HTMLElement>('[data-workflow-card]')!.click())
  const place = () => host.querySelector<HTMLElement>('[data-workflow-popout]')!.style.cssText
  const opened = place()
  expect(opened).toContain('left: 92px')
  const finished: ConversationWorkflow = {
    ...workflow,
    agents: workflow.agents.map((agent) =>
      agent.index === 1 ? { ...agent, state: 'done', durationMs: 9_000 } : agent,
    ),
  }
  // The render that moves the card, and the board's next update after it.
  render(undefined, undefined, finished)
  render(undefined, undefined, { ...finished })
  expect(column('Running').querySelector('[data-workflow-card]')).toBeNull()
  expect(place()).toBe(opened)
  vi.restoreAllMocks()
})

test('a queued card opens nothing but its title and a row for its agent', () => {
  render()
  act(() => column('Queued').querySelector<HTMLButtonElement>('[data-workflow-card]')!.click())
  const popout = host.querySelector<HTMLElement>('[data-workflow-popout]')!
  expect(popout.textContent).toContain('item-c')
  expect(popout.querySelectorAll('[data-workflow-agent]')).toHaveLength(0)
})

test('a workflow the runtime gave no agent list says so', () => {
  act(() =>
    root.render(
      <WorkflowBoardContent
        workflow={{ ...workflow, agents: [], agentsReported: false }}
        entries={[]}
        cli="claude-code"
        workspaceId="ws-1"
        owner="agent-1"
        onBack={() => undefined}
        onOpenAgent={() => undefined}
      />,
    ),
  )
  expect(host.textContent).toContain('Claude Code didn’t report this workflow’s agents.')
})

test('the Workflow call in the conversation is one row that opens the board', () => {
  const open = vi.fn()
  act(() =>
    root.render(
      <ChatWorkflowsProvider value={{ workflows: [workflow], open }}>
        <WorkflowRow tool={entries[0] as never} fallback={<span>plain</span>} />
      </ChatWorkflowsProvider>,
    ),
  )
  const row = host.querySelector<HTMLButtonElement>('[data-workflow-row]')!
  expect(row.textContent).toContain('Workflow build-items')
  expect(row.textContent).toContain('1 of 3 done, 1 running')
  act(() => row.click())
  expect(open).toHaveBeenCalledWith(workflow)
  act(() =>
    root.render(
      <ChatWorkflowsProvider value={{ workflows: [], open }}>
        <WorkflowRow tool={entries[0] as never} fallback={<span>plain</span>} />
      </ChatWorkflowsProvider>,
    ),
  )
  expect(host.textContent).toBe('plain')
})
