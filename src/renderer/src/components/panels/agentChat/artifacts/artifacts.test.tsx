// @vitest-environment jsdom
import { Model } from 'flexlayout-react'
import { act, useEffect, useState } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'

import type { StudioArtifact } from '../../../../../../../packages/studio-protocol/src/public'

vi.mock('../../agentPanelChunks', () => ({
  AgentChatView: ({ agentId }: { agentId: string }) => chatBeside?.() ?? <div data-testid="chat-beside">{agentId}</div>,
}))
/** What stands for the chat view beside the artifact, where a test needs more than its agent. */
let chatBeside: (() => React.ReactNode) | null = null

import { useWorkspaceStore } from '../../../../store/workspaceStore'
import { focusOrAddFileTab, registerModel, unregisterModel } from '../../../../utils/modelRegistry'
import { requestChatLinkOpen } from '../../../workspace/otherMachines/environmentChatOpenRequest'
import { requestPaneReveal } from '../../../workspace/pane/paneReveal'
import { ConversationLinkProvider, ConversationMarkdown } from '../conversationLinks'
import type { TranscriptToolEntry } from '../conversationProjection'
import { ConversationTransportProvider, type ConversationTransport } from '../conversationTransport'
import { registerMountedChatView } from '../mountedChatViews'
import { putSubagentViews, readSubagentViews } from '../subagentViewStack'
import { ArtifactCard } from './ArtifactCard'
import ArtifactDialog from './ArtifactDialog'
import { ArtifactHost } from './ArtifactHost'
import {
  ArtifactOwnerContext,
  closeArtifact,
  handOver,
  lendToArtifacts,
  NoChatBeside,
  openArtifact,
  takeHandedOver,
  useHeldByArtifact,
  useOpenedArtifact,
  type ArtifactOwner,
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
  chatBeside = null
  act(() => {
    root.unmount()
    closeArtifact()
  })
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

test('a card opens its version with the chat that owns it, wherever that chat runs', async () => {
  const seen: unknown[] = []
  function Seen() {
    seen.push(useOpenedArtifact())
    return null
  }
  await show(inChat(<ArtifactCard tool={saved(1)} fallback="step" />))
  await act(async () => say([artifact()]))
  await act(async () => host.querySelector('button')!.click())
  await show(<Seen />)
  expect(seen.at(-1)).toEqual({ owner, agentId: 'agent-1', artifactId: 'plan', version: 1, turnId: 'turn-1' })
})

const dialogText = () => document.querySelector('[data-artifact-open]')?.textContent ?? ''
const press = (label: string) =>
  act(async () => {
    const button = [...document.querySelectorAll<HTMLElement>('button, [role=radio], [role=menuitem]')].find(
      (each) => (each.getAttribute('aria-label') ?? each.textContent) === label,
    )
    if (!button) throw new Error(`No "${label}"`)
    button.click()
  })

async function openIt(opened: { version: number | null }) {
  const giveBack = lendToArtifacts({ transport, key, name: 'Plan the launch', cwd: '/repo', comments: null })
  await show(<ArtifactDialog opened={{ owner, agentId: 'agent-1', artifactId: 'plan', turnId: null, ...opened }} />)
  await act(async () => say([artifact()]))
  return giveBack
}

test('an open artifact has its chat beside it and says whose it is', async () => {
  const giveBack = await openIt({ version: null })
  expect(dialogText()).toContain('The words of version 2')
  expect(dialogText()).toContain('Made in Plan the launch.')
  const beside = document.querySelector('[data-artifact-chat]')!
  expect(beside.textContent).toContain('Plan the launch')
  expect(beside.querySelector('[data-testid=chat-beside]')?.textContent).toBe('agent-1')
  act(giveBack)
})

test('the version menu shows an older version, and the next version shows as it is saved', async () => {
  const giveBack = await openIt({ version: 2 })
  expect(document.querySelector('[role=radio]')).toBeNull()
  await press('Version 2, pick another')
  await press('Version 1')
  expect(dialogText()).toContain('The words of version 1')
  await press('Version 1, pick another')
  await press('Version 2: Shorter')
  await act(async () => say([artifact({ versions: [version(3), version(2), version(1)] })]))
  expect(dialogText()).toContain('The words of version 3')
  act(giveBack)
})

test('an older version that was opened stays put when a newer one is saved', async () => {
  const giveBack = await openIt({ version: 1 })
  await act(async () => say([artifact({ versions: [version(3), version(2), version(1)] })]))
  expect(dialogText()).toContain('The words of version 1')
  act(giveBack)
})

test('a version that could not be read says so and is asked for again', async () => {
  readArtifact.mockResolvedValueOnce({ ok: false, message: 'The machine went away.' })
  const giveBack = await openIt({ version: null })
  expect(dialogText()).toContain('The machine went away.')
  await press('Try again')
  expect(dialogText()).toContain('The words of version 2')
  act(giveBack)
})

test('the chat that an open artifact holds is not drawn twice, and another machine’s chat of the same id is', async () => {
  const held: boolean[] = []
  function Held() {
    held.splice(
      0,
      2,
      useHeldByArtifact(owner.chat, 'agent-1'),
      useHeldByArtifact({ environment: null, chatId: 'chat-1' }, 'agent-1'),
    )
    return null
  }
  await show(<Held />)
  expect(held).toEqual([false, false])
  act(() => openArtifact({ owner, agentId: 'agent-1', artifactId: 'plan', version: null, turnId: null }))
  expect(held).toEqual([true, false])
  act(closeArtifact)
  expect(held).toEqual([false, false])
})

test('the chat comes beside an artifact only once its own place has let it go, and goes back the same way', async () => {
  // What a view does with its draft: read as it is first drawn, saved as it goes.
  let draft = ''
  const read: string[] = []
  function View({ types }: { types: string }) {
    useState(() => read.push(draft))
    useEffect(
      () => () => {
        draft += types
      },
      [types],
    )
    return null
  }
  chatBeside = () => <View types="beside " />
  const Place = () => (useHeldByArtifact(owner.chat, 'agent-1') ? null : <View types="here " />)
  await show(
    <>
      <Place />
      <ArtifactHost />
    </>,
  )
  await act(async () => openArtifact({ owner, agentId: 'agent-1', artifactId: 'plan', version: null, turnId: null }))
  await vi.waitFor(() => expect(read).toEqual(['', 'here ']))
  await act(async () => closeArtifact())
  expect(read).toEqual(['', 'here ', 'here beside '])
})

test('what a view holds beside its draft is handed over once', () => {
  const held = { attachments: [], queuedTurns: [], queueHeld: true, sendTime: null }
  handOver('env/chat', 'agent-1', held)
  expect(takeHandedOver('env/chat', 'agent-2')).toBeNull()
  expect(takeHandedOver('env/chat', 'agent-1')).toBe(held)
  expect(takeHandedOver('env/chat', 'agent-1')).toBeNull()
})

test('a link to a chat that is gone says so, in a dialog that has a name', async () => {
  chatBeside = () => <NoChatBeside />
  await show(<ArtifactDialog opened={{ owner, agentId: 'agent-1', artifactId: 'plan', version: null, turnId: null }} />)
  expect(dialogText()).toContain('It is no longer kept with its chat.')
  const dialog = document.querySelector('[role=dialog]')!
  expect(document.getElementById(dialog.getAttribute('aria-labelledby')!)?.textContent).toBe('Artifact')
})

/** The dialog's close buttons that show, in a window wide enough for both sides and in a narrow one. */
const closesShown = (width: 'wide' | 'narrow') =>
  [...document.querySelectorAll('[role=dialog] button[aria-label="Close"]')].filter((button) => {
    for (let at: Element | null = button; at; at = at.parentElement)
      if (at.classList.contains(width === 'wide' ? 'min-[900px]:hidden' : 'max-[900px]:hidden')) return false
    return true
  })
const inChatSide = (button: Element | undefined) => button?.closest('[data-artifact-chat]') != null

test('the dialog has one close, over the chat, and in a narrow window on the side that shows', async () => {
  const giveBack = await openIt({ version: null })
  expect(closesShown('wide').map(inChatSide)).toEqual([true])
  expect(closesShown('narrow').map(inChatSide)).toEqual([false])
  await press('Made in Plan the launch')
  expect(closesShown('wide').map(inChatSide)).toEqual([true])
  expect(closesShown('narrow').map(inChatSide)).toEqual([true])
  act(giveBack)
})

test('the one close is there while the artifact loads, once its chat is gone, and for a sub-agent’s', async () => {
  for (const agentId of ['agent-1', 'agent-2']) {
    await show(
      <ArtifactDialog key={agentId} opened={{ owner, agentId, artifactId: 'plan', version: null, turnId: null }} />,
    )
    expect(closesShown('wide').map(inChatSide)).toEqual([true])
    expect(closesShown('narrow').map(inChatSide)).toEqual([false])
  }
  chatBeside = () => <NoChatBeside />
  await show(
    <ArtifactDialog
      key="gone"
      opened={{ owner, agentId: 'agent-1', artifactId: 'plan', version: null, turnId: null }}
    />,
  )
  expect(dialogText()).toContain('It is no longer kept with its chat.')
  expect(closesShown('wide')).toHaveLength(1)
  expect(closesShown('narrow')).toHaveLength(1)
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

test('in a narrow window the keyboard goes along to the side that is shown', async () => {
  const giveBack = await openIt({ version: null })
  await press('Made in Plan the launch')
  expect(document.activeElement).toBe(document.querySelector('[data-artifact-chat]'))
  await press('Back to it')
  expect(document.activeElement).toBe(document.querySelector('[data-artifact-open]'))
  act(giveBack)
})

test('the keyboard goes to the chat’s message box when the artifact closes, once the box is drawn', async () => {
  await show(<ArtifactHost />)
  await act(async () => openArtifact({ owner, agentId: 'agent-1', artifactId: 'plan', version: null, turnId: null }))
  await act(async () => closeArtifact())
  const box = host.appendChild(document.createElement('textarea'))
  let drawn = false
  const unregister = registerMountedChatView({
    workspaceId: 'view-1',
    agentId: 'agent-1',
    isFocused: () => false,
    toggleModelPicker: () => undefined,
    focusComposer: () => void (drawn && box.focus()),
  })
  await new Promise((resolve) => setTimeout(resolve, 40))
  drawn = true
  await vi.waitFor(() => expect(document.activeElement).toBe(box))
  unregister()
})

test('an open artifact closes when a tab comes forward in its chat, and stays when one does elsewhere', async () => {
  let open: unknown
  const Seen = () => ((open = useOpenedArtifact()), null)
  await show(
    <>
      <Seen />
      <ArtifactHost />
    </>,
  )
  await act(async () => openArtifact({ owner, agentId: 'agent-1', artifactId: 'plan', version: null, turnId: null }))
  act(() => requestPaneReveal('view-2', 'tab'))
  expect(open).not.toBeNull()
  act(() => requestPaneReveal('view-1', 'tab'))
  expect(open).toBeNull()
})

test('an open artifact closes when a file or a link to its own chat opens behind it', async () => {
  let open: unknown
  const Seen = () => ((open = useOpenedArtifact()), null)
  const tab = { type: 'tab', id: 'chat', component: 'agent' }
  registerModel(
    'view-1',
    Model.fromJson({ layout: { type: 'row', children: [{ type: 'tabset', id: 'chats', children: [tab] }] } }),
  )
  await show(
    <>
      <Seen />
      <ArtifactHost />
    </>,
  )
  const again = () =>
    act(async () => openArtifact({ owner, agentId: 'agent-1', artifactId: 'plan', version: null, turnId: null }))
  await again()
  // One that an agent opens behind what the person reads leaves the artifact up.
  act(() => void focusOrAddFileTab('view-1', '/repo/a.ts', 'a.ts', { select: false }))
  expect(open).not.toBeNull()
  act(() => void focusOrAddFileTab('view-1', '/repo/a.ts', 'a.ts'))
  expect(open).toBeNull()
  await again()
  act(() => void focusOrAddFileTab('view-1', '/repo/b.ts', 'b.ts'))
  expect(open).toBeNull()
  await again()
  act(() => requestChatLinkOpen({ kind: 'chat', environmentId: null, chatId: 'chat-1', agentId: null }))
  expect(open).toBeNull()
  unregisterModel('view-1')
})

test('an open artifact closes when the window goes to another page', async () => {
  let open: unknown
  const Seen = () => ((open = useOpenedArtifact()), null)
  await show(
    <>
      <Seen />
      <ArtifactHost />
    </>,
  )
  await act(async () => openArtifact({ owner, agentId: 'agent-1', artifactId: 'plan', version: null, turnId: null }))
  expect(open).not.toBeNull()
  act(() => useWorkspaceStore.setState({ activeGlobalSurface: 'settings' }))
  expect(open).toBeNull()
  act(() => useWorkspaceStore.setState({ activeGlobalSurface: null }))
})

test('a link to a sub-agent’s artifact shows the sub-agent beside it, and closing goes back to what was shown', () => {
  const was = [{ kind: 'chat', agentId: 'agent-7' }] as const
  putSubagentViews('view-1', 'agent-1', was)
  act(() =>
    openArtifact({ owner, agentId: 'agent-2', artifactId: 'plan', version: null, turnId: null }, [
      { kind: 'chat', agentId: 'agent-2' },
    ]),
  )
  expect(readSubagentViews('view-1', 'agent-1')).toEqual([{ kind: 'chat', agentId: 'agent-2' }])
  act(closeArtifact)
  expect(readSubagentViews('view-1', 'agent-1')).toEqual(was)
  putSubagentViews('view-1', 'agent-1', [])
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
  const comments = { subscribe: () => () => undefined, read: () => nothing, comment, edit: vi.fn(), send: vi.fn() }
  const lent = { transport, key, name: 'Plan the launch', cwd: '/repo' }
  const giveBack = lendToArtifacts({ ...lent, comments: null })
  await show(<ArtifactDialog opened={{ owner, agentId: 'agent-1', artifactId: 'plan', turnId: null, version: null }} />)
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
  const comments = { subscribe: () => () => undefined, read: () => nothing, comment, edit: vi.fn(), send: vi.fn() }
  readArtifact.mockResolvedValue({ ok: true, read: { version: 2, content } })
  const giveBack = lendToArtifacts({ transport, key, name: 'Plan the launch', cwd: '/repo', comments })
  await show(<ArtifactDialog opened={{ owner, agentId: 'agent-1', artifactId: 'plan', turnId: null, version: null }} />)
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
