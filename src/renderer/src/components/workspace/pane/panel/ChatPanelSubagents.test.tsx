// @vitest-environment jsdom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'

import type { SubagentFamily, SubagentFamilyMember } from '../../../panels/agentChat/subagentFamilyMember'
import { ChatPanelParentLink, ChatPanelSubagents, subagentsInOrder } from './ChatPanelSubagents'

const lane = {
  kind: 'tool',
  id: 'lane-1',
  name: 'Agent',
  subagentLane: true,
  status: 'running',
  input: { description: 'Review the calendar', subagent_type: 'Design review' },
} as never

const member = (over: Partial<SubagentFamilyMember> = {}): SubagentFamilyMember => ({
  key: 'lane:lane-1',
  kind: 'lane',
  name: 'Review the calendar',
  cli: 'claude-code',
  state: 'working',
  words: 'Working',
  open: vi.fn(),
  source: { kind: 'lane', lane },
  ...over,
})

const family = (over: Partial<SubagentFamily> = {}): SubagentFamily => ({
  parent: null,
  lane: null,
  children: [member()],
  hasMore: false,
  loadingEarlier: false,
  loadEarlier: vi.fn(),
  ...over,
})

const List = ({ family: shown }: { family: SubagentFamily }) => (
  <ChatPanelSubagents workspaceId="w" family={shown} artifacts={made} openArtifact={openArtifact} />
)

const HARNESS_LOGO = 'path[fill="#D97757"]' // design-tokens-allow: the harness's own brand colour, as its logo draws it

const openArtifact = vi.fn()
const made = [
  {
    agentId: 'sub-1',
    artifact: { id: 'new', title: 'The new page', format: 'page', versions: [{ version: 3, at: 9 }] },
  },
  {
    agentId: 'sub-1',
    artifact: { id: 'old', title: 'The old page', format: 'page', versions: [{ version: 1, at: 2 }] },
  },
].map((each) => ({ ...each, transport: { readArtifact: () => new Promise(() => undefined) }, key: {} })) as never

let root: Root | null = null
let host: HTMLElement

function render(node: React.ReactNode) {
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
  act(() => root!.render(node))
}

beforeEach(() => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
})

afterEach(() => {
  act(() => root?.unmount())
  root = null
  host.remove()
})

// The panel stands outside the chat's conversation context, which is what a
// lane's glyph reads, so without the parent's harness every row fell back to
// the generic glyph while the same agent wore its logo in the transcript.
test("a lane wears its parent chat's harness logo, though the panel is outside the chat", () => {
  render(<List family={family()} />)
  expect(host.querySelector(HARNESS_LOGO)).not.toBeNull()
})

test('a lane of a chat whose harness is unknown keeps the generic glyph', () => {
  render(<List family={family({ children: [member({ cli: null })] })} />)
  expect(host.querySelector(HARNESS_LOGO)).toBeNull()
})

test('a row goes where the family says', () => {
  const open = vi.fn()
  render(<List family={family({ children: [member({ open })] })} />)
  act(() => host.querySelector<HTMLElement>('[data-panel-row="action"]')!.click())
  expect(open).toHaveBeenCalledOnce()
})

test('a child at work has a Stop beside its row, which stops it and does not open it', () => {
  const open = vi.fn()
  const stop = vi.fn(async () => true)
  render(<List family={family({ children: [member({ open, stop })] })} />)
  const button = host.querySelector<HTMLButtonElement>('button[aria-label="Stop this agent"]')
  expect(button).not.toBeNull()
  expect(host.querySelector('[data-panel-row="action"] button')).toBeNull()
  act(() => button!.click())
  expect(stop).toHaveBeenCalledOnce()
  expect(open).not.toHaveBeenCalled()
})

test('a child that cannot be stopped from here has no Stop', () => {
  render(<List family={family()} />)
  expect(host.querySelector('button[aria-label="Stop this agent"]')).toBeNull()
})

test('no children and nothing unread: nothing at all', () => {
  render(<List family={family({ children: [] })} />)
  expect(host.textContent).toBe('')
})

test('those at work or waiting come first, each group as it started', () => {
  const named = (name: string, state: SubagentFamilyMember['state']) => member({ key: name, name, state })
  const ordered = subagentsInOrder([
    named('finished', 'done'),
    named('at work', 'working'),
    named('failed', 'failed'),
    named('waiting', 'waiting'),
  ])
  expect(ordered.map((entry) => entry.name)).toEqual(['at work', 'waiting', 'finished', 'failed'])
})

test('the way back up names the main chat by what it goes by, and a parent agent by its name', () => {
  const open = vi.fn()
  render(
    <ChatPanelParentLink
      parent={{ name: 'Calendar', kind: 'main', relation: 'Main chat', cli: 'claude-code', open }}
    />,
  )
  expect(host.textContent).toBe('Main chatCalendar')
  act(() => host.querySelector<HTMLElement>('button')!.click())
  expect(open).toHaveBeenCalledOnce()
  act(() => root?.unmount())
  render(
    <ChatPanelParentLink
      parent={{ name: 'Find it', kind: 'agent', relation: 'Parent agent', cli: 'claude-code', open }}
    />,
  )
  expect(host.textContent).toBe('Find itParent agent')
})

const chatMember = (state: SubagentFamilyMember['state'], over: object = {}) =>
  member({
    key: 'chat:sub-1',
    kind: 'chat',
    name: 'Find the router',
    state,
    words: state === 'done' ? 'Done' : 'Stopped',
    source: {
      kind: 'chat',
      subagent: {
        id: 'sub-1',
        name: 'Find the router',
        cli: 'codex',
        readOnly: true,
        status: state === 'done' ? 'completed' : 'stopped',
        task: '',
        startedAt: 0,
        endedAt: 90_000,
        error: null,
        pullRequests: [{ number: 7, state: 'merged', url: 'https://example.com/7', title: 'Fix the router' }],
        ...over,
      },
    },
  })

test('one that is done is its name alone, with the newest thing it made and its pull request at the end', () => {
  render(<List family={family({ children: [chatMember('done')] })} />)
  expect(host.textContent).toBe('Find the router')
  expect(host.querySelector('[data-panel-row]')!.getAttribute('aria-label')).toBe(
    'Find the router. Done. Read-only: it can’t change anything',
  )
  expect(host.querySelectorAll('[data-thread-artifact]')).toHaveLength(1)
  act(() => host.querySelector<HTMLElement>('[data-thread-artifact="new"]')!.click())
  expect(openArtifact).toHaveBeenCalledWith(expect.objectContaining({ agentId: 'sub-1' }))
  expect(host.querySelector('[data-thread-pull-request="merged"]')!.getAttribute('aria-label')).toBe(
    'Fix the router. Pull request merged',
  )
})

test('one that was stopped says so in words', () => {
  render(<List family={family({ children: [chatMember('stopped')] })} />)
  expect(host.textContent).toContain('Stopped')
})
