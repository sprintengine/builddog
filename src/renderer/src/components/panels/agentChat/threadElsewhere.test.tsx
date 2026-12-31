// @vitest-environment jsdom
import { act, forwardRef, Fragment, useImperativeHandle, useRef, type ReactNode } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'

import type { ConversationSubagent } from '../../../../../../packages/conversation-protocol/src/public'
import type { StudioArtifact } from '../../../../../../packages/studio-protocol/src/public'
import type { ConversationEvent } from '../../../../../shared/conversation-runtime'
import { CONNECTION_QUIET_MS } from '../../../hooks/useLasting'
import type { ConversationTransport } from './conversationTransport'
import type { ProjectArtifact } from './projectThreads'
import { fakePairedStudios, type PairedStudiosDouble } from '../../../studio/environmentStudio.double'

// A project's thread that runs on another machine than the project: the
// project is on mac-mini, the thread on build-box, and this window reaches
// each by its own pairing. The thread is read and answered on build-box; what
// mac-mini says of it is its row. A window that does not reach build-box says
// so in words.

vi.mock('@legendapp/list/react', () => ({
  LegendList: forwardRef(function LegendList(
    {
      data,
      renderItem,
      keyExtractor,
      ListFooterComponent,
    }: {
      data: unknown[]
      renderItem: (props: { item: unknown; index: number }) => ReactNode
      keyExtractor: (item: unknown) => string
      ListFooterComponent?: ReactNode
    },
    ref,
  ) {
    const scroller = useRef<HTMLDivElement>(null)
    useImperativeHandle(ref, () => ({
      scrollToEnd: async () => undefined,
      scrollToIndex: async () => undefined,
      scrollToOffset: async () => undefined,
      getScrollableNode: () => scroller.current,
      getState: () => ({ positionAtIndex: () => 0, positionByKey: () => 0 }),
    }))
    return (
      <div ref={scroller}>
        {data.map((item, index) => (
          <Fragment key={keyExtractor(item)}>{renderItem({ item, index })}</Fragment>
        ))}
        {ListFooterComponent}
      </div>
    )
  }),
}))
vi.mock('../../../studio/environmentChatSnapshots', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../studio/environmentChatSnapshots')>()),
  windowEnvironmentChatSnapshots: () => null,
}))

// A microphone, and a machine that turns what it heard into text once `heard` is called.
const speech = vi.hoisted(() => ({
  reach: null as unknown,
  opened: (_recording: unknown) => undefined as void,
}))
vi.mock('./dictation/dictationReach', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./dictation/dictationReach')>()),
  dictationUnsupportedReason: () => null,
  useDictationReach: () => speech.reach,
}))
vi.mock('./dictation/dictationRecorder', () => ({
  startDictationRecording: () => new Promise((resolve) => (speech.opened = resolve)),
}))

const PROJECT = { workspaceId: 'chat-store', agentId: 'agent-lead' }
const THREAD = { workspaceId: 'chat-tax', agentId: 'agent-tax' }
const MINI = { route: 'tailnet:mini', name: 'mac-mini' }
const BOX = { route: 'tailnet:box', name: 'build-box' }

const row = (over: Partial<ConversationSubagent> = {}): ConversationSubagent => ({
  ...THREAD,
  title: 'Fix tax',
  providerId: 'claude-agent',
  modelId: 'opus',
  readOnly: false,
  status: 'working',
  task: 'Fix the tax rounding',
  startedAt: 1,
  elsewhere: { environmentId: 'env-box', chatId: THREAD.workspaceId, machine: 'build-box' },
  ...over,
})
const asking = row({ status: 'needs_input', waitingFor: 'Which region?' })

let seq = 0
const event = (type: string, payload: Record<string, unknown>): ConversationEvent =>
  ({
    id: `e-${++seq}`,
    seq,
    sessionId: 's',
    ...THREAD,
    providerId: 'claude-agent',
    modelId: 'opus',
    type,
    createdAt: seq * 1000,
    payload,
  }) as ConversationEvent
const question = () => [
  event('user_message', { turnId: 't', text: 'Fix the tax rounding' }),
  event('turn_started', { turnId: 't' }),
  event('approval_requested', {
    turnId: 't',
    requestId: 'ask-1',
    kind: 'question',
    summary: 'Which region?',
    questions: [
      {
        question: 'Which region?',
        header: 'Region',
        multiSelect: false,
        options: [
          { label: 'Ireland', description: 'Rounds each line' },
          { label: 'France', description: 'Rounds the total' },
        ],
      },
    ],
  }),
]

let studio: PairedStudiosDouble
let root: Root
let place: HTMLElement
const { followEnvironmentChats } = await import('../../../studio/environmentChats')
const { default: AgentChatView } = await import('../AgentChatView')
const { WorkTab } = await import('../../workspace/pane/WorkTab')
const { useWorkspaceStore } = await import('../../../store/workspaceStore')
const { farViewOf } = await import('../../../utils/windowViews.test-helper')
const { HasSideContext } = await import('./workTabViews')
const { placeChatSide, resetChatSides } = await import('../../workspace/pane/chatSide')
const { openSubagentView, resetSubagentViews } = await import('./subagentViewStack')
const { resetRemoteChats } = await import('./remoteChatRegistry')
const { useFollowProjectThreads, useProjectThreads } = await import('./projectThreads')
const { SubagentRequests } = await import('./subagentRequests')
const { usePaneReach } = await import('./paneChat')
const { usePublishWindowProjects } = await import('../../projects/projectsModel')
const { ConfirmDialogProvider } = await import('../../ui')
const { windowProjectOf } = await import('../../projects/projects.double')

const PROJECTS = [
  windowProjectOf({
    id: 'p1',
    name: 'Storefront',
    route: MINI.route,
    environmentId: 'env-mini',
    chatId: PROJECT.workspaceId,
    agentId: PROJECT.agentId,
  }),
]
let made: readonly ProjectArtifact[] = []

function Window() {
  usePublishWindowProjects(PROJECTS)
  made = useProjectThreads('layer', PROJECT.agentId)?.artifacts ?? []
  return (
    <>
      <HasSideContext.Provider value={true}>
        <AgentChatView
          workspaceId="layer"
          agentId={PROJECT.agentId}
          chat={{ environment: MINI, chatId: PROJECT.workspaceId, listed: { title: 'Storefront' } }}
        />
      </HasSideContext.Provider>
      <WorkTab workspaceId="layer" active />
    </>
  )
}

const settle = () => act(async () => void (await new Promise((resolve) => setTimeout(resolve, 0))))
async function open(reached: boolean, rows: readonly ConversationSubagent[]) {
  followEnvironmentChats(reached ? [MINI, BOX] : [MINI])
  root = createRoot(place)
  await act(async () =>
    root.render(
      <ConfirmDialogProvider>
        <Window />
      </ConfirmDialogProvider>,
    ),
  )
  await settle()
  await say([event('user_message', { turnId: 'p', text: 'Sort out the store' })], PROJECT.agentId)
  await act(async () => studio.push('conversation.subagents', { subagents: rows }, PROJECT))
  await settle()
}
/** What build-box sends of the thread's chat. */
async function say(events: ConversationEvent[], agentId: string = THREAD.agentId) {
  await act(async () => {
    studio.frame({ type: 'snapshot', page: { events, hasMore: false, beforeCursor: null }, generation: 'g' }, agentId)
    studio.frame({ type: 'synchronized', seq: events.at(-1)!.seq!, generation: 'g' }, agentId)
  })
  await settle()
}
const press = (words: string) =>
  act(async () => [...place.querySelectorAll('button')].find((each) => each.textContent?.includes(words))!.click())
const openThread = () =>
  act(async () => openSubagentView('layer', PROJECT.agentId, { kind: 'chat', agentId: THREAD.agentId }))

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  useWorkspaceStore.setState({ chatViews: [{ ...farViewOf(MINI.route, PROJECT.workspaceId), key: 'layer' }] })
  placeChatSide('layer', {
    narrow: false,
    strips: true,
    behind: false,
    alone: false,
    ofProject: true,
    agentId: PROJECT.agentId,
  })
  place = document.body.appendChild(document.createElement('div'))
  const listed = { ...THREAD, title: 'Tax, as build-box calls it', phase: 'running', updatedAt: 1, createdAt: 1 }
  const api = { platform: 'darwin' }
  Object.assign(window, { api, matchMedia: () => ({ matches: true, addEventListener() {}, removeEventListener() {} }) })
  Element.prototype.scrollIntoView = () => undefined
  // The message box measures its words, which jsdom cannot.
  Range.prototype.getClientRects = () => [] as unknown as DOMRectList
  studio = fakePairedStudios(api, {
    'conversation.list': (_params, machine) => ({
      conversations:
        machine === 'box'
          ? [{ ...listed, providerId: 'claude-agent', modelId: 'opus', turnCount: 1, lastSeq: 1, sessionId: 's' }]
          : [],
    }),
    'session.list': () => ({ ok: true, sessions: [] }),
    'workspaces.list': () => ({ workspaces: [] }),
    'conversation.answerQuestion': () => ({}),
    'conversation.interrupt': () => ({}),
    'conversation.send': () => ({}),
  })
  for (const served of ['conversation-sessions', 'artifacts']) studio.capabilities.add(served)
})
afterEach(async () => {
  resetChatSides()
  await act(async () => root.unmount())
  place.remove()
  resetSubagentViews()
  resetRemoteChats()
  speech.reach = null
  vi.unstubAllGlobals()
})

test('a thread opens in the Work tab like any other, and is read and written to on the machine that runs it', async () => {
  const tasks = { done: 1, total: 3, current: 'Write a test' }
  await open(true, [row({ tasks })])
  const work = place.querySelector('[data-work-tab]')!
  const home = () => work.querySelector('[data-work-home]')!.closest('.hidden') === null
  expect(work.querySelector('[data-project-thread="agent-tax"]')!.textContent).toContain('build-box')
  expect(home()).toBe(true)
  await openThread()
  await settle()
  expect(home()).toBe(false)
  // By its address: build-box's own client, and the chat's ids there.
  expect(studio.follows.filter((each) => each.ref.agentId === THREAD.agentId)).toMatchObject([
    { connectionId: 'box', ref: THREAD, open: true },
  ])
  // Its name and nothing else: its row on the home page says where it runs and how far it is.
  expect(work.querySelector('[data-subagent-header]')!.textContent).toBe('Fix tax')
  expect(place.querySelector('[data-subagent-work]')).toBeNull()
  await say(question().slice(0, 2))
  expect(place.textContent).toContain('Fix the tax rounding')
  expect(place.querySelector('[data-thread-out-of-reach]')).toBeNull()
  await act(async () => work.querySelector<HTMLElement>('[data-work-back]')!.click())
  expect(home()).toBe(true)
})

test('a thread that is opened again shows its messages at once, and is not read again', async () => {
  await open(true, [row()])
  const work = () => place.querySelector('[data-work-tab]')!
  const reads = () => studio.follows.filter((each) => each.ref.agentId === THREAD.agentId)
  const leave = () => act(async () => work().querySelector<HTMLElement>('[data-work-back]')!.click())
  await openThread()
  await settle()
  // Nothing has been read of it yet, which is not an empty chat.
  expect(work().textContent).not.toContain('No messages yet')
  await say(question().slice(0, 2))
  await leave()
  // What it gets while nobody sees it is in it when it is opened.
  await act(async () =>
    studio.frame(
      { type: 'event', event: event('user_message', { turnId: 'later', text: 'And the gift cards' }) },
      THREAD.agentId,
    ),
  )
  act(() => openSubagentView('layer', PROJECT.agentId, { kind: 'chat', agentId: THREAD.agentId }))
  const top = work().querySelector('[data-work-view="top"]')!
  expect(top.textContent).toContain('Fix the tax rounding')
  expect(top.textContent).toContain('And the gift cards')
  expect(reads()).toHaveLength(1)
})

test('a thread that was left long ago is drawn from what the window kept, and only what is new is read', async () => {
  await open(true, [row()])
  const reads = () => studio.follows.filter((each) => each.ref.agentId === THREAD.agentId)
  await openThread()
  await settle()
  await say(question().slice(0, 2))
  // The Work tab draws it no more.
  act(() => resetSubagentViews())
  await settle()
  expect(reads()).toMatchObject([{ open: false }])
  act(() => openSubagentView('layer', PROJECT.agentId, { kind: 'chat', agentId: THREAD.agentId }))
  expect(place.querySelector('[data-work-tab]')!.textContent).toContain('Fix the tax rounding')
  await settle()
  expect(reads()).toHaveLength(2)
  expect(reads()[1]!.options).toMatchObject({ generation: 'g' })
})

test.each(['is recording', 'is still starting', 'has a message waiting for its words'])(
  'a thread that is left while its microphone %s stops it, and sends nothing',
  async (phase) => {
    let heard = (_answer: unknown) => undefined as void
    const source = {
      stage: async () => 'upload',
      transcribe: () => new Promise((resolve) => (heard = resolve)),
      discard: async () => undefined,
    }
    speech.reach = { source, status: { providers: [{}], selected: null } }
    const recording = { stop: vi.fn(async () => ({ wav: new Uint8Array(), durationMs: 1000 })), cancel: vi.fn() }
    await open(true, [row()])
    await openThread()
    await settle()
    await say([...question().slice(0, 2), event('turn_completed', { turnId: 't' })])
    const view = place.querySelector('[data-work-view]')!
    const microphone = () => view.querySelector<HTMLElement>('[data-dictation]')!
    await act(async () => microphone().click())
    await vi.waitFor(() => expect(microphone().dataset.dictation).toBe('starting'))
    await settle()
    if (phase !== 'is still starting') {
      await act(async () => speech.opened(recording))
      expect(microphone().dataset.dictation).toBe('recording')
    }
    if (phase === 'has a message waiting for its words') {
      const box = view.querySelector('[data-composer-field]')!
      const enter = new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })
      await act(async () => (box.querySelector('[contenteditable], textarea') ?? box).dispatchEvent(enter))
      expect(microphone().dataset.dictation).toBe('transcribing')
    }
    await act(async () => view.querySelector<HTMLElement>('[data-work-back]')!.click())
    if (phase === 'is still starting') await act(async () => speech.opened(recording))
    await settle()
    expect((view as HTMLElement).dataset.workView).toBe('kept')
    expect(recording.stop).toHaveBeenCalledOnce()
    // What was said waits in the message box.
    await act(async () => heard({ ok: true, result: { text: 'Round each line' } }))
    await settle()
    expect(view.querySelector('[data-composer-field]')!.textContent).toContain('Round each line')
    expect(studio.writes().filter((each) => each.method === 'conversation.send')).toEqual([])
  },
)

test('its question is in the project’s chat, and the answer goes to the machine that asked', async () => {
  await open(true, [asking])
  await say(question())
  const asked = place.querySelector('[data-subagent-request="agent-tax"]')!
  expect(asked.textContent).toContain('Fix tax')
  expect(asked.textContent).toContain('on build-box')
  expect(asked.textContent).toContain('Which region?')
  await press('Ireland')
  await settle()
  await press('Answer')
  await settle()
  expect(studio.writes().filter((each) => each.connectionId === 'box')).toEqual([
    {
      connectionId: 'box',
      method: 'conversation.answerQuestion',
      params: { key: THREAD, requestId: 'ask-1', answers: { 'Which region?': 'Ireland' } },
    },
  ])
})

test('a window that does not reach its machine shows its last state and says where to go', async () => {
  await open(false, [asking])
  const asked = place.querySelector('[data-subagent-request="agent-tax"]')!
  expect(asked.textContent).toContain('Which region?')
  expect(asked.textContent).toContain('You can answer on build-box')
  await openThread()
  await settle()
  const words = place.querySelector('[data-thread-out-of-reach]')!.textContent
  expect(words).toContain('This thread is on build-box')
  expect(words).toContain('Last seen: Which region?')
  expect(studio.follows.some((each) => each.ref.agentId === THREAD.agentId)).toBe(false)
  // The machine is paired while the thread is open: its chat takes the words' place.
  await act(async () => followEnvironmentChats([MINI, BOX]))
  await settle()
  expect(place.querySelector('[data-thread-out-of-reach]')).toBeNull()
  expect(studio.follows.filter((each) => each.ref.agentId === THREAD.agentId && each.open)).toMatchObject([
    { connectionId: 'box' },
  ])
})

test('a thread that waits for its turn has no chat yet, and is read as soon as it has one', async () => {
  const elsewhere = { environmentId: 'env-box', chatId: '', machine: 'build-box' }
  await open(true, [row({ status: 'queued', elsewhere })])
  await openThread()
  await settle()
  expect(place.querySelector('[data-thread-out-of-reach]')!.textContent).toBe('Starts when another one is done')
  await act(async () => studio.push('conversation.subagents', { subagents: [row()] }, PROJECT))
  await settle()
  expect(studio.follows.find((each) => each.ref.agentId === THREAD.agentId)).toMatchObject({ ref: THREAD, open: true })
})

test('what it made is followed on its own machine, and not where this window does not reach it', async () => {
  const page: StudioArtifact = { id: 'plan', title: 'Tax plan', format: 'document', versions: [{ version: 1, at: 1 }] }
  await open(true, [row()])
  await act(async () => studio.push('artifacts.list', { artifacts: [page] }, THREAD))
  await settle()
  expect(made.map(({ agentId, artifact }) => [agentId, artifact.title])).toEqual([['agent-tax', 'Tax plan']])
  // Opened from the project's card, it is read there too: the thread's transport goes with it.
  expect(made[0]!.transport.environment.route).toBe(BOX.route)
  // The machine is removed from this computer: what it made goes with it, and the thread's row stays.
  await act(async () => followEnvironmentChats([MINI]))
  await settle()
  expect(made).toEqual([])
})

/** A project's chat on this window's own Studio, whose own threads are read off this window's records. */
function HomeProject() {
  useFollowProjectThreads({
    on: true,
    workspaceId: 'home',
    agentId: PROJECT.agentId,
    chatId: 'home',
    workspaceRoot: '/Users/dev/storefront',
    transport: homeTransport,
    personAt: null,
  })
  return <SubagentRequests placement="transcript" workspaceId="home" agentId={PROJECT.agentId} />
}
const homeTransport = {
  services: {
    followPush: (input: { onPayload: (frame: unknown) => void }) => {
      input.onPayload({ subagents: [asking] })
      return () => undefined
    },
  },
} as unknown as ConversationTransport

test('a project on this computer asks for its thread elsewhere in the same way, with no record of it here', async () => {
  followEnvironmentChats([BOX])
  root = createRoot(place)
  await act(async () => root.render(<HomeProject />))
  await settle()
  await say(question())
  await press('France')
  await press('Answer')
  await settle()
  expect(studio.writes()).toEqual([
    {
      connectionId: 'box',
      method: 'conversation.answerQuestion',
      params: { key: THREAD, requestId: 'ask-1', answers: { 'Which region?': 'France' } },
    },
  ])
})

test('a machine that goes away while its thread asks leaves the question’s words, and where to answer', async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true })
  try {
    await open(true, [asking])
    await say(question())
    await act(async () => studio.setState('box', 'reconnecting'))
    const asked = () => place.querySelector('[data-subagent-request="agent-tax"]')!.textContent
    expect(asked()).toContain('Ireland')
    await act(async () => vi.advanceTimersByTimeAsync(CONNECTION_QUIET_MS + 1))
    expect(asked()).not.toContain('Ireland')
    expect(asked()).toContain('You can answer on build-box')
    await act(async () => studio.setState('box', 'open'))
    await settle()
    expect(asked()).toContain('Ireland')
  } finally {
    vi.useRealTimers()
  }
})

test('a thread that is first opened while its machine is away says so, and not that it is empty', async () => {
  await open(true, [row()])
  await act(async () => studio.setState('box', 'reconnecting'))
  await openThread()
  await settle()
  const empty = () => [...place.querySelectorAll('[data-chat-empty]')].map((each) => each.textContent).at(-1) ?? null
  expect(empty()).toBe("Can't reach build-box right now. The messages show here once it's back.")
  await act(async () => studio.setState('box', 'open'))
  await say(question().slice(0, 2))
  expect(empty()).toBeNull()
  expect(place.textContent).toContain('Fix the tax rounding')
})

test('a thread of another machine’s project that runs on this computer is this window’s own chat', async () => {
  const LOCAL = { route: 'local', name: 'This computer' }
  followEnvironmentChats([MINI, LOCAL])
  root = createRoot(place)
  await act(async () =>
    root.render(
      <ConfirmDialogProvider>
        <Window />
      </ConfirmDialogProvider>,
    ),
  )
  await settle()
  const here = { environmentId: 'env-local', chatId: THREAD.workspaceId, machine: 'dev-macbook-air' }
  await act(async () => studio.push('conversation.subagents', { subagents: [row({ elsewhere: here })] }, PROJECT))
  await openThread()
  await settle()
  expect(studio.follows.filter((each) => each.ref.agentId === THREAD.agentId && each.open)).toMatchObject([
    { connectionId: 'local', ref: THREAD },
  ])
  // Nothing in it is another machine's: what it opens beside itself opens as any chat's here does.
  const reach: (string | null)[] = []
  const Reach = () => {
    reach.push(usePaneReach('layer', THREAD.agentId).machine)
    return null
  }
  const beside = createRoot(document.createElement('div'))
  await act(async () => beside.render(<Reach />))
  await act(async () => beside.unmount())
  expect(reach.at(-1)).toBeNull()
})
