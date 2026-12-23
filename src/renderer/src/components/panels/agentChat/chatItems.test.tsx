// @vitest-environment jsdom
// A jump to something in a chat by its id, as an extension asks for one: the
// rows are drawn as the chat draws them, and the jump goes to a step, opening
// the fold that hides it, a message, a turn, a sub-agent's card or a step of
// a sub-agent, loading earlier pages first when it must.

import { act, useCallback, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'

import { ConversationLinkProvider } from './conversationLinks'
import type { TranscriptToolEntry } from './conversationProjection'
import type { ConversationTimelineRow } from './conversationTimeline'
import { useConversationSearchJump } from './conversationSearchJump'
import { setConversationDisclosures } from './conversationViewState'
import { locateChatItem } from './chatItems'
import { AssistantTurnBlock } from './timelineRows'
import { quoteInChat, showInChat } from './chatDelivery'
import { registerMountedChatView } from './mountedChatViews'
import { laneJumpAgent, requestConversationItem } from '../../../utils/conversationHistoryNavigation'

const tool = (id: string, more: Partial<TranscriptToolEntry> = {}): TranscriptToolEntry =>
  ({
    kind: 'tool',
    id,
    turnId: 't1',
    name: 'Read',
    input: { file_path: `/work/${id}.ts` },
    status: 'done',
    ...more,
  }) as TranscriptToolEntry

const user = (id: string): ConversationTimelineRow => ({
  kind: 'user',
  id: `user:${id}`,
  entry: { kind: 'user', id, text: `Message ${id}` },
})

const turn = (turnId: string, tools: TranscriptToolEntry[]): ConversationTimelineRow => ({
  kind: 'assistant',
  id: `assistant:${turnId}`,
  entry: { kind: 'assistant', turnId, text: 'Done.', reasoning: '', status: 'complete' },
  tools,
  decisions: [],
})

const lane = tool('lane-1', {
  name: 'Agent',
  subagentLane: true,
  input: { description: 'Look around', prompt: 'Look around' },
  children: [tool('inner-1'), tool('lane-2', { name: 'Agent', subagentLane: true, children: [tool('inner-2')] })],
})
const outer = tool('outer', { children: [tool('nested')] })
const RECENT = [user('m2'), turn('t2', [tool('a'), tool('b'), outer, lane])]
const EARLIER = [user('m1'), turn('t1', [tool('old-1'), tool('old-2')])]

let host: HTMLElement
let unmount: () => void
const seen = { lanes: [] as string[], uncovered: 0, caughtUp: 0, following: true, loads: 0, scrolled: [] as string[] }

/** `held` is a turn that the chat holds back while nobody can see it. */
function Chat({ more, held }: { more: boolean; held?: ConversationTimelineRow }) {
  const [rows, setRows] = useState<ConversationTimelineRow[]>(RECENT)
  const [hasMore, setHasMore] = useState(more)
  const root = useRef<HTMLDivElement>(null)
  const loadEarlier = useCallback(async () => {
    seen.loads += 1
    seen.following = false
    await Promise.resolve()
    setRows([...EARLIER, ...RECENT])
    setHasMore(false)
  }, [])
  const { flashRowId } = useConversationSearchJump({
    workspaceId: 'ws',
    agentId: 'agent',
    rows,
    hydrated: true,
    hasMore,
    loadingEarlier: false,
    loadEarlier,
    scrollToRow: (_index, id) => void seen.scrolled.push(id),
    pauseFollowing: () => (seen.following = false),
    reportError: () => undefined,
    items: {
      caughtUp: true,
      catchUp: () => {
        seen.caughtUp += 1
        if (held) setRows((now) => [...now, held])
      },
      following: () => seen.following,
      resumeFollowing: () => (seen.following = true),
      uncover: () => (seen.uncovered += 1),
      openFolds: (ids) => setConversationDisclosures('view', ids, true),
      openLane: (id) => void seen.lanes.push(id),
      scroller: () =>
        root.current ? { root: root.current, scrollTo: (offset) => (root.current!.scrollTop = offset) } : null,
    },
  })
  return (
    <ConversationLinkProvider
      workspaceId="ws"
      agentId="agent"
      viewKey="view"
      cwd="/work"
      workspaceRoot="/work"
      providerId="claude"
    >
      <div ref={root} data-flash={flashRowId ?? ''}>
        {rows.map((row) =>
          row.kind === 'assistant' ? (
            <AssistantTurnBlock
              key={row.id}
              entry={row.entry}
              tools={row.tools}
              decisions={[]}
              chrome={{ assistantName: 'Claude', onRetry: () => undefined, retryDisabled: true, cli: null }}
            />
          ) : (
            <p key={row.id}>{row.id}</p>
          ),
        )}
      </div>
    </ConversationLinkProvider>
  )
}

// React draws what a step changed as each `act` ends, so a jump takes several.
const settle = async () => {
  for (let turn = 0; turn < 6; turn++) await act(async () => void (await new Promise((done) => setTimeout(done, 60))))
}
const flashed = () => host.querySelector<HTMLElement>('[data-flash]')!.dataset.flash
const lit = () => host.querySelector('.attention-row-pulse')?.getAttribute('data-chat-item') ?? null

async function jump(item: string, more = false, held?: ConversationTimelineRow) {
  act(() => createdRoot.render(<Chat more={more} held={held} />))
  let end: string | undefined
  act(() => void requestConversationItem('ws', 'agent', item).then((how) => (end = how)))
  await settle()
  return end
}

let createdRoot: ReturnType<typeof createRoot>
beforeEach(() => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  Object.assign(window, { matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {} }) })
  // jsdom lays nothing out, and a jump waits for a view that has a height.
  vi.spyOn(Element.prototype, 'clientHeight', 'get').mockReturnValue(600)
  Object.assign(seen, { lanes: [], uncovered: 0, caughtUp: 0, following: true, loads: 0, scrolled: [] })
  host = document.createElement('div')
  document.body.appendChild(host)
  createdRoot = createRoot(host)
  unmount = () => act(() => createdRoot.unmount())
})
afterEach(() => {
  unmount()
  host.remove()
  setConversationDisclosures('view', ['group:a', 'group:old-1'], false)
  vi.restoreAllMocks()
})

test('a step that is folded away has its fold opened, and the step alone is lit', async () => {
  act(() => createdRoot.render(<Chat more={false} />))
  expect(host.querySelector('[data-chat-item="b"]')).toBeNull()
  expect(await jump('b')).toBe('shown')
  expect(host.querySelector('[data-chat-item="b"]')).not.toBeNull()
  expect(lit()).toBe('b')
  expect(flashed()).toBe('')
  expect(seen.scrolled[0]).toBe('assistant:t2')
})

test('a call that was made inside another call goes to the step that shows it', async () => {
  expect(await jump('nested')).toBe('shown')
  expect(lit()).toBe('outer')
})

test('a message and a turn light their whole row', async () => {
  expect(await jump('m2')).toBe('shown')
  expect(flashed()).toBe('user:m2')
  expect(await jump('t2')).toBe('shown')
  expect(flashed()).toBe('assistant:t2')
})

test('an item from earlier in the history is loaded first', async () => {
  expect(await jump('old-2', true)).toBe('shown')
  expect(seen.loads).toBe(1)
  expect(lit()).toBe('old-2')
})

test('a step that a covered chat holds back is brought in before the chat answers', async () => {
  expect(await jump('new-1', false, turn('t3', [tool('new-1')]))).toBe('shown')
  expect(lit()).toBe('new-1')
  expect(seen.uncovered).toBe(1)
  expect(seen.caughtUp).toBe(1)
})

test('a lane goes to its card, and a step inside it to the sub-agent’s own view', async () => {
  expect(await jump('lane-1')).toBe('shown')
  expect(lit()).toBe('lane-1')
  expect(seen.lanes).toEqual([])
  // The sub-agent's view takes the jump over, so the chat has not answered yet.
  expect(await jump('inner-1')).toBeUndefined()
  expect(seen.lanes).toEqual(['lane-1'])
  expect(locateChatItem(RECENT, 'inner-2', true)).toMatchObject({ at: 'lane', laneId: 'lane-2' })
  expect(locateChatItem(RECENT, 'lane-2', true)).toMatchObject({ at: 'lane', laneId: 'lane-1' })
  expect(laneJumpAgent('agent', 'lane-1')).not.toBe('agent')
})

test('an item that the chat does not hold leaves it where it was, still following its end', async () => {
  expect(await jump('nothing', true)).toBe('missing')
  expect(seen.loads).toBe(1)
  expect(seen.scrolled).toEqual([])
  expect(seen.uncovered).toBe(0)
  expect(seen.following).toBe(true)
})

test('a press answers for the chat and for the item, and a quote goes to the view of the layer it reached', async () => {
  expect(await showInChat(() => null, 'agent', 'b')).toBe(false)
  expect(await showInChat(() => 'ws', 'agent', undefined)).toBe(true)
  act(() => createdRoot.render(<Chat more={false} />))
  let shown: unknown
  act(() => void showInChat(async () => 'ws', 'agent', 'nothing').then((how) => (shown = how)))
  await settle()
  expect(shown).toBe('no-item')

  const quotes: string[] = []
  const reach = vi.fn(async () => 'ws')
  const quoted = quoteInChat(reach, 'agent', 'Words')
  // The chat is drawn only after it was asked for, as one that was not in front is.
  const unregister = registerMountedChatView({
    workspaceId: 'ws',
    agentId: 'agent',
    isFocused: () => false,
    toggleModelPicker: () => undefined,
    insertExtensionQuote: (text) => quotes.push(text) > 0,
  })
  expect(await quoted).toBe(true)
  expect(quotes).toEqual(['Words'])
  // Too long: refused before the person is moved anywhere.
  expect(await quoteInChat(reach, 'agent', 'x'.repeat(8001))).toBe('too-long')
  expect(reach).toHaveBeenCalledTimes(1)
  unregister()
})
