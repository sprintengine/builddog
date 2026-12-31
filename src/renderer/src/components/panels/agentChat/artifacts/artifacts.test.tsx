// @vitest-environment jsdom
import { Actions, DockLocation, Model, type IJsonModel, type TabNode } from 'flexlayout-react'
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, onTestFinished, test, vi } from 'vitest'

import type { StudioArtifact } from '../../../../../../../packages/studio-protocol/src/public'

import { useToastStore } from '../../../../store/toastStore'
import { useWorkspaceStore } from '../../../../store/workspaceStore'
import { registerModel, unregisterModel } from '../../../../utils/modelRegistry'
import { tabsets } from '../../../workspace/pane/paneDock'
import { notifyPaneSlotsMoved } from '../../../workspace/pane/paneSlots'
import { subscribeChatLinkOpenRequest } from '../../../workspace/otherMachines/environmentChatOpenRequest'
import { ConversationLinkProvider, ConversationMarkdown } from '../conversationLinks'
import type { TranscriptToolEntry } from '../conversationProjection'
import {
  ConversationTransportProvider,
  localConversationTransport,
  type ConversationTransport,
} from '../conversationTransport'
import { resetSubagentViews, useNeededThreads } from '../subagentViewStack'
import { ArtifactCard } from './ArtifactCard'
import { ArtifactPane } from './ArtifactPane'
import {
  ArtifactOwnerContext,
  lendToArtifacts,
  NoChatForArtifacts,
  openArtifact,
  openArtifactLink,
  type ArtifactOwner,
  type OpenedArtifact,
} from './openArtifact'

// A chat of another machine, named by its route: a card and an open artifact
// read it over the chat's own transport and nothing else.
const owner: ArtifactOwner = {
  workspaceId: 'view-1',
  rootAgentId: 'agent-1',
  chat: { environment: { route: 'paired:mac-mini', name: 'mac-mini' }, chatId: 'chat-1', listed: {} },
}
const key = { workspaceId: 'view-1', agentId: 'agent-1', workspaceRoot: '/repo' }

const version = (n: number, note?: string) => ({ version: n, at: n, ...(note ? { note } : {}) })
const artifact = (over: Partial<StudioArtifact> = {}) =>
  ({
    id: 'plan',
    title: 'Launch plan',
    format: 'document',
    versions: [version(2, 'Shorter'), version(1)],
    ...over,
  }) as StudioArtifact

let say: (artifacts: readonly StudioArtifact[]) => void
let readArtifact: ReturnType<typeof vi.fn>
let transport: ConversationTransport
let root: Root
let host: HTMLElement

beforeEach(() => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  readArtifact = vi.fn(async ({ version: n }: { version: number }) => ({
    ok: true,
    read: { version: n, content: `The words of version ${n}` },
  }))
  transport = {
    environment: { id: 'env-1' },
    capabilities: {},
    followArtifacts: (_: unknown, follower: { onArtifacts: typeof say }) => {
      say = follower.onArtifacts
      return () => undefined
    },
    readArtifact,
  } as unknown as ConversationTransport
  host = document.body.appendChild(document.createElement('div'))
  root = createRoot(host)
})

afterEach(() => {
  act(() => root.unmount())
  resetSubagentViews()
  useWorkspaceStore.setState({ workspaces: [], chatViews: [] })
  host.remove()
})

const saved = (n: number) =>
  ({
    kind: 'tool',
    id: `save-${n}`,
    turnId: `turn-${n}`,
    name: 'mcp__builddog__artifact_save',
    status: 'completed',
    input: { artifactId: 'plan', title: 'Launch plan', format: 'document' },
    output: JSON.stringify({ artifactId: 'plan', title: 'Launch plan', format: 'document', version: n, url: 'x' }),
  }) as unknown as TranscriptToolEntry

const inChat = (node: React.ReactNode) => (
  <ConversationTransportProvider value={transport}>
    <ArtifactOwnerContext.Provider value={owner}>
      <ConversationLinkProvider workspaceId="view-1" agentId="agent-1" viewKey="v" cwd="/repo" workspaceRoot="/repo">
        {node}
      </ConversationLinkProvider>
    </ArtifactOwnerContext.Provider>
  </ConversationTransportProvider>
)

const show = async (node: React.ReactNode) => {
  await act(async () => root.render(node))
}

test('the newest save shows what it looks like, and an older one only its line', async () => {
  await show(
    inChat(
      <>
        <ArtifactCard tool={saved(1)} fallback="step" />
        <ArtifactCard tool={saved(2)} fallback="step" />
      </>,
    ),
  )
  await act(async () => say([artifact()]))
  const cards = [...host.querySelectorAll('[data-artifact-card]')]
  expect(cards.map((card) => card.textContent)).toEqual([
    'Launch planVersion 1',
    'Launch planVersion 2The words of version 2',
  ])
  expect(readArtifact).toHaveBeenCalledTimes(1)
})

test('an artifact that its server no longer has goes back to an ordinary step', async () => {
  await show(inChat(<ArtifactCard tool={saved(1)} fallback="step" />))
  await act(async () => say([]))
  expect(host.textContent).toBe('step')
})

const shownText = () => document.querySelector('[data-artifact-open]')?.textContent ?? ''
const press = (label: string) =>
  act(async () => {
    const button = [...document.querySelectorAll<HTMLElement>('button, [role=radio], [role=menuitem]')].find(
      (each) => (each.getAttribute('aria-label') ?? each.textContent) === label,
    )
    if (!button) throw new Error(`No "${label}"`)
    button.click()
  })

const openAt = (version: number | null, over: Partial<OpenedArtifact> = {}): OpenedArtifact => ({
  rootAgentId: 'agent-1',
  under: [],
  agentId: 'agent-1',
  artifactId: 'plan',
  asked: { key: 'first', version, turnId: null },
  ...over,
})
const onOpenAgent = vi.fn()
const pane = (opened: OpenedArtifact) => <ArtifactPane owner={owner} opened={opened} onOpenAgent={onOpenAgent} />

async function openIt(opened: { version: number | null }) {
  const giveBack = lendToArtifacts({ transport, key, name: 'Plan the launch', cwd: '/repo', comments: null })
  await show(pane(openAt(opened.version)))
  await act(async () => say([artifact()]))
  return giveBack
}

/** This window's chat 'view-1', with its tools. */
const inWindow = () =>
  useWorkspaceStore.setState({
    chatViews: [
      {
        key: 'view-1',
        layoutModel: { layout: { type: 'row', children: [] } },
        paneState: { open: false, activeTabId: null, tabs: [] },
      },
    ] as never,
  })
const tabs = () => useWorkspaceStore.getState().chatViews[0]!.paneState!
const plan = { owner, agentId: 'agent-1', artifactId: 'plan', version: null, turnId: null }

test('a card opens its version in a tab of the chat that it stands in', async () => {
  inWindow()
  await show(inChat(<ArtifactCard tool={saved(1)} fallback="step" />))
  await act(async () => say([artifact()]))
  await act(async () => host.querySelector('button')!.click())
  expect(tabs().tabs).toEqual([
    {
      id: expect.any(String),
      kind: 'artifact',
      artifact: openAt(1, { asked: { key: expect.any(String), version: 1, turnId: 'turn-1' } }),
    },
  ])
  expect(tabs().activeTabId).toBe(tabs().tabs[0]!.id)
})

test('an artifact that is open already comes forward in its own tab, on the version that was asked for', () => {
  inWindow()
  openArtifact(plan)
  openArtifact({ ...plan, artifactId: 'poster' })
  const [first, second] = tabs().tabs
  expect(tabs().activeTabId).toBe(second!.id)
  openArtifact({ ...plan, version: 1 })
  expect(tabs().tabs.map(({ id }) => id)).toEqual([first!.id, second!.id])
  expect(tabs().activeTabId).toBe(first!.id)
  expect(tabs().tabs[0]!.artifact!.asked).toMatchObject({ version: 1 })
  // Another agent's of the same name is another artifact.
  openArtifact({ ...plan, agentId: 'agent-2' })
  expect(tabs().tabs).toHaveLength(3)
})

test('an artifact that the side has no room for says so', () => {
  inWindow()
  const tabs = Array.from({ length: 24 }, (_, index) => ({ id: `t${index}`, kind: 'browser', url: 'about:blank' }))
  useToastStore.setState({ toasts: [] })
  useWorkspaceStore.setState({
    chatViews: [{ ...useWorkspaceStore.getState().chatViews[0]!, paneState: { open: true, activeTabId: 't0', tabs } }],
  } as never)
  openArtifact(plan)
  expect(useToastStore.getState().toasts.map(({ title }) => title)).toEqual(['There are too many tabs open here'])
})

test('an open artifact goes to the version that it is opened on again', async () => {
  const giveBack = await openIt({ version: null })
  expect(shownText()).toContain('The words of version 2')
  await show(pane(openAt(1, { asked: { key: 'second', version: 1, turnId: null } })))
  expect(shownText()).toContain('The words of version 1')
  act(giveBack)
})

test('a sub-agent’s artifact names the sub-agent, which stays drawn, and goes to it', async () => {
  let needed: readonly { agentId: string; parentAgentId: string }[] = []
  function Needed() {
    needed = useNeededThreads('view-1', 'agent-1')
    return null
  }
  const deep = openAt(null, { agentId: 'agent-3', under: ['agent-2'] })
  const giveBack = lendToArtifacts({
    transport,
    key: { ...key, agentId: 'agent-3' },
    name: 'Draw the poster',
    cwd: '/repo',
    comments: null,
  })
  await show(
    <>
      <Needed />
      {pane(deep)}
    </>,
  )
  await act(async () => say([artifact()]))
  expect(needed).toEqual([
    { agentId: 'agent-2', parentAgentId: 'agent-1' },
    { agentId: 'agent-3', parentAgentId: 'agent-2' },
  ])
  const name = host.querySelector<HTMLElement>('[data-artifact-agent]')!
  expect(name.textContent).toBe('Draw the poster')
  await act(async () => name.click())
  expect(onOpenAgent).toHaveBeenCalledOnce()
  await show(<Needed />)
  expect(needed).toEqual([])
  act(giveBack)
})

test('a link to another chat’s artifact goes to that chat, and opens it beside it there', () => {
  inWindow()
  vi.spyOn(localConversationTransport, 'environment', 'get').mockReturnValue({ id: 'env-here' } as never)
  const asked = vi.fn()
  const stop = subscribeChatLinkOpenRequest(asked)
  const link = {
    environmentId: 'env-here',
    chatId: 'chat-9',
    agentId: 'agent-2',
    artifactId: 'plan',
    under: ['agent-9'],
  }
  openArtifactLink(link, owner)
  stop()
  expect(asked).toHaveBeenCalledExactlyOnceWith(
    { kind: 'chat', environmentId: 'env-here', chatId: 'chat-9', agentId: 'agent-9' },
    expect.any(Function),
  )
  expect(tabs().tabs).toEqual([])
  // Once the window has drawn it.
  asked.mock.calls[0]![1]('view-1')
  expect(tabs().tabs[0]!.artifact).toMatchObject({ rootAgentId: 'agent-9', under: [], agentId: 'agent-2' })
  vi.restoreAllMocks()
})

test('what the chat itself made says nothing of whose it is, since the chat is beside it', async () => {
  const giveBack = await openIt({ version: null })
  expect(host.querySelector('[data-artifact-agent]')).toBeNull()
  act(giveBack)
})

test('an artifact whose chat is not there says so', async () => {
  await show(
    <>
      <NoChatForArtifacts workspaceId="view-1" agentId="agent-1" />
      {pane(openAt(null))}
    </>,
  )
  expect(shownText()).toContain('It is no longer kept with its chat.')
})

/** The window's layout of the chat: a strip of the agents' chats, and one with the artifact beside it. */
function layOut(agents: readonly string[], inFront?: string) {
  const model = Model.fromJson({
    global: {},
    layout: {
      type: 'row',
      children: [
        ...(agents.length
          ? [
              {
                type: 'tabset',
                id: 'chats',
                selected: Math.max(0, agents.indexOf(inFront ?? '')),
                children: agents.map((agentId) => ({
                  type: 'tab',
                  name: agentId,
                  component: 'agent',
                  config: { agentId },
                })),
              },
            ]
          : []),
        {
          type: 'tabset',
          id: 'side',
          config: { dock: 'beside' },
          children: [{ type: 'tab', id: 'pane-plan', component: 'pane-tab', config: { paneTabId: 'plan' } }],
        },
      ],
    },
  } as IJsonModel)
  model.addChangeListener(() => notifyPaneSlotsMoved('view-1'))
  registerModel('view-1', model)
  onTestFinished(() => unregisterModel('view-1'))
  return model
}
/** The agents whose chats are in front of their strips. */
const chatsInFront = (model: Model) =>
  tabsets(model).flatMap((strip) => {
    const { agentId } = ((strip.getSelectedNode() as TabNode | undefined)?.getConfig() ?? {}) as { agentId?: string }
    return agentId ?? []
  })

test.each([
  ['its tab was closed', ['agent-2'], 'agent-2'],
  ['its tab was closed and no other chat is open', [], undefined],
  ['the window came up with another chat over it', ['agent-1', 'agent-2'], 'agent-2'],
])('an artifact says that its chat is not open, and one click opens it: %s', async (_, agents, inFront) => {
  inWindow()
  const model = layOut(agents, inFront)
  await show(pane(openAt(null)))
  expect(shownText()).toContain('The chat that this belongs to isn’t open')
  await press('Open the chat')
  expect(chatsInFront(model)).toEqual(['agent-1'])
  // The artifact is still in view beside it, and shows once the chat is drawn.
  expect(tabsets(model).map((strip) => strip.getSelectedNode()?.getId())).toContain('pane-plan')
  expect(shownText()).not.toContain('isn’t open')
  let giveBack = () => undefined as void
  await act(
    async () => void (giveBack = lendToArtifacts({ transport, key, name: 'Plan', cwd: '/repo', comments: null })),
  )
  await act(async () => say([artifact()]))
  expect(shownText()).toContain('The words of version 2')
  giveBack()
})

test('a chat that is opened from its artifact does not cover it, where New chat stands in the artifact’s strip', async () => {
  inWindow()
  const model = layOut([])
  const newChat = { type: 'tab', id: 'new', component: 'new-agent' }
  model.doAction(Actions.addTab(newChat, 'side', DockLocation.CENTER, -1, false))
  await show(pane(openAt(null)))
  await press('Open the chat')
  expect(chatsInFront(model)).toEqual(['agent-1'])
  expect(tabsets(model).map((strip) => strip.getSelectedNode()?.getId())).toContain('pane-plan')
})

test('an artifact whose chat is only loading waits for it', async () => {
  inWindow()
  const model = layOut(['agent-1', 'agent-2'], 'agent-1')
  await show(pane(openAt(null, { agentId: 'agent-3' })))
  expect(shownText()).not.toContain('isn’t open')
  // Another chat is put over it while it loads: the layout has drawn it, and it still loads.
  const [mine, other] = tabsets(model)[0]!.getChildren() as [TabNode, TabNode]
  ;(mine as unknown as { setRendered: (drawn: boolean) => void }).setRendered(true)
  await act(async () => void model.doAction(Actions.selectTab(other.getId())))
  expect(shownText()).not.toContain('isn’t open')
})

test('the version menu shows an older version, and the next version shows as it is saved', async () => {
  const giveBack = await openIt({ version: 2 })
  expect(document.querySelector('[role=radio]')).toBeNull()
  await press('Version 2, pick another')
  await press('Version 1')
  expect(shownText()).toContain('The words of version 1')
  await press('Version 1, pick another')
  await press('Version 2: Shorter')
  await act(async () => say([artifact({ versions: [version(3), version(2), version(1)] })]))
  expect(shownText()).toContain('The words of version 3')
  act(giveBack)
})

test('an older version that was opened stays put when a newer one is saved', async () => {
  const giveBack = await openIt({ version: 1 })
  await act(async () => say([artifact({ versions: [version(3), version(2), version(1)] })]))
  expect(shownText()).toContain('The words of version 1')
  act(giveBack)
})

test('a version that could not be read says so and is asked for again', async () => {
  readArtifact.mockResolvedValueOnce({ ok: false, message: 'The machine went away.' })
  const giveBack = await openIt({ version: null })
  expect(shownText()).toContain('The machine went away.')
  await press('Try again')
  expect(shownText()).toContain('The words of version 2')
  act(giveBack)
})

test('a machine that is away has not lost the artifact, and is asked again', async () => {
  vi.useFakeTimers()
  try {
    let end: (away: boolean) => void = () => undefined
    const followArtifacts = vi.fn((_: unknown, follower: { onArtifacts: typeof say; onEnd: typeof end }) => {
      ;({ onArtifacts: say, onEnd: end } = follower)
      return () => undefined
    })
    Object.assign(transport, { followArtifacts })
    await show(inChat(<ArtifactCard tool={saved(1)} fallback="step" />))
    await act(async () => end(true))
    expect(host.querySelector('[data-artifact-card]')).not.toBeNull()
    await act(async () => vi.advanceTimersByTime(5_000))
    expect(followArtifacts).toHaveBeenCalledTimes(2)
    await act(async () => end(false))
    expect(host.textContent).toBe('step')
  } finally {
    vi.useRealTimers()
  }
})

const menuItems = () => [...document.querySelectorAll('[role=menu] [role=menuitem]')].map((each) => each.textContent)

/** Right-clicks `on`, which jsdom lays out nowhere: the drawing gets a box, and `on` is what is under the pointer. */
async function rightClickOn(on: Element) {
  const box = vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 200, 100))
  document.elementsFromPoint = () => [on]
  const event = new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 50, clientY: 25, button: 2 })
  await act(async () => void on.dispatchEvent(event))
  return { event, done: () => box.mockRestore() }
}

test('a right-click on an open document comments on the part under it, and only where its chat takes comments', async () => {
  const comment = vi.fn()
  const nothing = { comments: [], sends: 0 }
  const comments = {
    subscribe: () => () => undefined,
    read: () => nothing,
    comment,
    edit: vi.fn(),
    send: vi.fn(),
    notePicture: vi.fn(),
  }
  const lent = { transport, key, name: 'Plan the launch', cwd: '/repo' }
  const giveBack = lendToArtifacts({ ...lent, comments: null })
  await show(pane(openAt(null)))
  await act(async () => say([artifact()]))
  const words = () => document.querySelector('[data-artifact-open] p')!
  const readOnly = await rightClickOn(words())
  expect(readOnly.event.defaultPrevented).toBe(false)
  expect(menuItems()).toEqual([])
  readOnly.done()

  act(giveBack)
  let takeBack = () => undefined as void
  await act(async () => void (takeBack = lendToArtifacts({ ...lent, comments })))
  const open = await rightClickOn(words())
  expect(menuItems()).toEqual(['Leave a comment'])
  await act(async () => document.querySelector<HTMLElement>('[role=menuitem]')!.click())
  expect(comment).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({
      quote: 'The words of version 2',
      visual: expect.objectContaining({ name: 'Launch plan, version 2', spot: { x: 25, y: 25 } }),
    }),
    expect.anything(),
  )
  open.done()
  act(takeBack)
})

/** An open page, or a document with a visual in it, in a chat that takes comments: `comment` hears each one. */
async function openToComment(content: string, format: StudioArtifact['format'] = 'page') {
  const comment = vi.fn()
  const nothing = { comments: [], sends: 0 }
  const comments = {
    subscribe: () => () => undefined,
    read: () => nothing,
    comment,
    edit: vi.fn(),
    send: vi.fn(),
    notePicture: vi.fn(),
  }
  readArtifact.mockResolvedValue({ ok: true, read: { version: 2, content } })
  const giveBack = lendToArtifacts({ transport, key, name: 'Plan the launch', cwd: '/repo', comments })
  await show(pane(openAt(null)))
  await act(async () => say([artifact({ format })]))
  // A page without a script is drawn once its sanitizer is imported. The wait does not
  // throw inside `act`, which would lose the update that it waits for.
  for (let turn = 0; turn < 500 && !document.querySelector('[data-artifact-open] iframe'); turn++)
    await act(async () => new Promise((resolve) => setTimeout(resolve, 10)))
  // jsdom lays nothing out: each frame is 200 by 100, at the window's corner.
  const box = vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 200, 100))
  const sizes = (['clientWidth', 'offsetWidth', 'clientHeight', 'offsetHeight'] as const).map((side) =>
    vi.spyOn(HTMLElement.prototype, side, 'get').mockReturnValue(side.endsWith('Width') ? 200 : 100),
  )
  return {
    comment,
    leave: () => act(async () => document.querySelector<HTMLElement>('[role=menuitem]')!.click()),
    done: () => {
      box.mockRestore()
      for (const size of sizes) size.mockRestore()
      act(giveBack)
    },
  }
}
const onPart = (words: string, selector: string) =>
  expect.objectContaining({
    quote: words,
    visual: expect.objectContaining({ spot: { x: 25, y: 25 }, element: expect.objectContaining({ selector }) }),
  })

test('a right-click in a page that runs no script comments on the part under it', { timeout: 20_000 }, async () => {
  const { comment, leave, done } = await openToComment('<p id="pay">Pay now</p>')
  const frame = document.querySelector<HTMLIFrameElement>('[data-artifact-open] iframe')!
  const page = frame.contentDocument!
  page.body.innerHTML = '<p id="pay">Pay now</p>'
  const pay = page.getElementById('pay')!
  page.elementFromPoint = () => pay
  act(() => void frame.dispatchEvent(new Event('load')))
  await act(
    async () =>
      void pay.dispatchEvent(
        new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 50, clientY: 25, button: 2 }),
      ),
  )
  expect(menuItems()).toEqual(['Leave a comment'])
  await leave()
  expect(comment).toHaveBeenCalledExactlyOnceWith(onPart('Pay now', '#pay'), expect.anything())
  done()
})

test('a right-click in a page that runs a script comments on the part that the page says is there', async () => {
  const { comment, leave, done } = await openToComment('<button id="pay">Pay now</button><script></script>')
  Object.defineProperty(navigator, 'userActivation', { configurable: true, get: () => ({ isActive: true }) })
  const frame = document.querySelector<HTMLIFrameElement>('[data-artifact-open] iframe')!
  const channel = 'builddog-visual'
  const says = (message: object) =>
    act(
      async () =>
        void window.dispatchEvent(
          new MessageEvent('message', { data: { channel, ...message }, source: frame.contentWindow }),
        ),
    )
  const asked = vi.spyOn(frame.contentWindow!, 'postMessage')
  frame.tabIndex = 0
  frame.focus()
  await says({ type: 'right-click', x: 50, y: 25 })
  expect(menuItems()).toEqual(['Leave a comment'])
  const question = asked.mock.calls.map(([each]) => each as { type: string; id: number; x: number; y: number })
  const { id, x, y } = question.find((each) => each.type === 'pick-at')!
  expect([x, y]).toEqual([50, 25])
  const rect = { x: 0, y: 0, width: 9, height: 9 }
  const element = { selector: '#pay', tagName: 'button', text: 'Pay now', attributes: {}, outerHtml: '<button>', rect }
  await says({ type: 'picked', id, element })
  await leave()
  expect(comment).toHaveBeenCalledExactlyOnceWith(onPart('Pay now', '#pay'), expect.anything())
  done()
})

/** Right-clicks the part under (50, 25) in a visual's frame: by event where the app reads the page, by message where it cannot. */
async function rightClickIn(frame: HTMLIFrameElement, scripted: boolean) {
  if (scripted) {
    Object.defineProperty(navigator, 'userActivation', { configurable: true, get: () => ({ isActive: true }) })
    frame.tabIndex = 0
    frame.focus()
    const data = { channel: 'builddog-visual', type: 'right-click', x: 50, y: 25 }
    await act(async () => void window.dispatchEvent(new MessageEvent('message', { data, source: frame.contentWindow })))
    return
  }
  act(() => void frame.dispatchEvent(new Event('load')))
  const at = { bubbles: true, cancelable: true, clientX: 50, clientY: 25, button: 2 }
  await act(async () => void frame.contentDocument!.body.dispatchEvent(new MouseEvent('contextmenu', at)))
}

/** The answer of the visual that a script runs in, to each question that it is asked about a point. */
function answersWith(frame: HTMLIFrameElement, element: object | null) {
  const asked: Array<[number, number]> = []
  vi.spyOn(frame.contentWindow!, 'postMessage').mockImplementation((message: { type: string; id: number } & object) => {
    if (message.type !== 'pick-at') return
    const { x, y } = message as unknown as { x: number; y: number }
    asked.push([x, y])
    const data = { channel: 'builddog-visual', type: 'picked', id: message.id, element }
    window.dispatchEvent(new MessageEvent('message', { data, source: frame.contentWindow }))
  })
  return asked
}

/** Turns Comment on and clicks on (50, 25), through the layer that covers the document. */
async function commentWithButton() {
  await act(async () => document.querySelector<HTMLElement>('[aria-label="Comment"]')!.click())
  const over = document.querySelector('[data-visual-comments] button')!
  const click = new MouseEvent('click', { bubbles: true, clientX: 50, clientY: 25, detail: 1 })
  await act(async () => void over.dispatchEvent(click))
}

const TWO_VISUALS = (visual: string) =>
  `The plan.\n\n\`\`\`visual\n<p>Costs</p><script></script>\n\`\`\`\n\n\`\`\`visual\n${visual}\n\`\`\`\n`

test.each([
  ['without a script', '<p id="sales">Sales</p>', false],
  ['with a script', '<p id="sales">Sales</p><script></script>', true],
])(
  'a comment on a visual %s in an open document is on the part of it that was clicked',
  { timeout: 20_000 },
  async (_, visual, scripted) => {
    const { comment, leave, done } = await openToComment(TWO_VISUALS(visual), 'document')
    const frames = () => [...document.querySelectorAll<HTMLIFrameElement>('[data-artifact-open] iframe')]
    for (let turn = 0; turn < 500 && frames().length < 2; turn++)
      await act(async () => new Promise((resolve) => setTimeout(resolve, 10)))
    const frame = frames()[1]!
    document.elementsFromPoint = () => [frame]
    if (scripted) {
      const rect = { x: 0, y: 0, width: 9, height: 9 }
      const part = { selector: '#sales', tagName: 'p', text: 'Sales', attributes: {}, outerHtml: '<p>', rect }
      answersWith(frame, part)
    } else {
      const page = frame.contentDocument!
      page.body.innerHTML = '<p id="sales">Sales</p>'
      page.elementFromPoint = () => page.getElementById('sales')
    }
    await rightClickIn(frame, scripted)
    expect(menuItems()).toEqual(['Leave a comment'])
    await leave()
    expect(comment).toHaveBeenCalledExactlyOnceWith(onPart('Sales', 'visual:nth-of-type(2) #sales'), expect.anything())
    // The Comment button, and a click on the same place, make the same comment.
    await commentWithButton()
    expect(comment).toHaveBeenCalledTimes(2)
    expect(comment.mock.calls[1]).toEqual(comment.mock.calls[0])
    done()
  },
)

test('a comment on a visual that says nothing of the point names the visual in the document', async () => {
  const { comment, leave, done } = await openToComment(TWO_VISUALS('<p>Sales</p><script></script>'), 'document')
  const frame = document.querySelectorAll<HTMLIFrameElement>('[data-artifact-open] iframe')[1]!
  document.elementsFromPoint = () => [frame]
  const asked = answersWith(frame, null)
  await rightClickIn(frame, true)
  await leave()
  expect(asked).toContainEqual([50, 25])
  const { element } = comment.mock.calls[0]![0].visual
  expect(element).toMatchObject({ tag: 'visual', selector: 'visual:nth-of-type(2)', html: '' })
  done()
})

test('a visual in a document’s preview card, or in a reply, leaves a right-click alone', async () => {
  const content = '```visual\n<p>Sales</p><script></script>\n```\n'
  readArtifact.mockResolvedValue({ ok: true, read: { version: 2, content } })
  await show(
    inChat(
      <>
        <ArtifactCard tool={saved(2)} fallback="step" />
        <ConversationMarkdown text={content} />
      </>,
    ),
  )
  await act(async () => say([artifact()]))
  const frames = [...host.querySelectorAll('iframe')]
  expect(frames).toHaveLength(2)
  for (const frame of frames) {
    const told = vi.spyOn(frame.contentWindow!, 'postMessage')
    await act(async () => void frame.dispatchEvent(new Event('load')))
    expect(told.mock.calls.map(([each]) => each)).not.toContainEqual(expect.objectContaining({ wanted: true }))
    await rightClickIn(frame, true)
    expect(menuItems()).toEqual([])
  }
})

test('a double-click comments on an open picture, and selects a word in an open document', async () => {
  const doubleClick = (on: Element) =>
    act(
      async () =>
        void on.dispatchEvent(
          new MouseEvent('dblclick', { bubbles: true, cancelable: true, clientX: 50, clientY: 25, detail: 2 }),
        ),
    )
  const words = await openToComment('Read this first', 'document')
  await doubleClick(document.querySelector('[data-artifact-open] p')!)
  expect(words.comment).not.toHaveBeenCalled()
  words.done()
  act(() => root.unmount())
  root = createRoot(host)
  const picture = await openToComment('data:image/png;base64,iVBORw0KGgo=', 'picture')
  await doubleClick(document.querySelector('[data-artifact-open] img')!)
  expect(picture.comment).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({ visual: expect.objectContaining({ spot: { x: 25, y: 25 } }) }),
    expect.anything(),
    { emptyGoes: true },
  )
  picture.done()
})
