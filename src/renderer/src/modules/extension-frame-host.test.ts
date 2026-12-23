import assert from 'node:assert/strict'
import { test } from 'vitest'

import type { StudioExtensionCallAnswer } from '../../../../packages/studio-protocol/src/public'
import { EXTENSION_FRAME_PRESS_COOLDOWN_MS, EXTENSION_FRAME_RATE_LIMIT } from '../../../shared/extension-frames'
import {
  createExtensionFrameHost,
  frameShownToPerson,
  type ExtensionFrameHostOptions,
  type ShownElement,
} from './extension-frame-host'

// The window's side of a frame's bridge: it hears the frame's own window
// alone, holds each message to the frame's budget, passes host calls to the
// Studio and carries out a client method only once the Studio admitted it.

const frame = { name: 'frame' } as unknown as MessageEventSource
const stranger = { name: 'stranger' } as unknown as MessageEventSource

function harness(
  answers: Record<string, StudioExtensionCallAnswer> = {},
  shown?: () => boolean,
  extra: Partial<ExtensionFrameHostOptions> = {},
) {
  // The tabs that the window was asked to bring forward, and the links that it was asked to open.
  const focusedTabs: unknown[] = []
  const openedLinks: string[] = []
  const shownItems: unknown[] = []
  const quotes: unknown[] = []
  const posted: Array<Record<string, unknown>> = []
  const called: string[] = []
  const toasts: unknown[] = []
  const ready: number[] = []
  const left: boolean[] = []
  // Studio's events the window follows for the frame, and the deliver of each.
  const followed: Array<{ event: string; deliver: (payload: unknown) => void; stopped: boolean }> = []
  let clock = 0
  // The frame's window, until the surface's frame is taken out of the page.
  let source: MessageEventSource | null = frame
  const host = createExtensionFrameHost({
    source: () => source,
    post: (message) => posted.push(message as Record<string, unknown>),
    workspaceId: 'ws-1',
    call: async (method) => {
      called.push(method)
      return answers[method] ?? { ok: true, result: { from: method } }
    },
    client: {
      toast: (params) => toasts.push(params),
      chatDraft: async () => ({ ok: true }),
      openDoor: (id) => id === 'deck',
      focusTab: (input) => focusedTabs.push(input) > 0,
      showChatItem: async (input) =>
        input.id === 'gone' ? false : shownItems.push(input) > 0 && (input.item === 'lost' ? 'no-item' : true),
      quoteInChat: async (input) => (input.text.length > 8000 ? 'too-long' : quotes.push(input) > 0),
      openLink: async (url) => openedLinks.push(url) > 0,
      followStudioEvent: (event, deliver) => {
        const entry = { event, deliver, stopped: false }
        followed.push(entry)
        return () => void (entry.stopped = true)
      },
    },
    locale: () => 'en-GB',
    ...(shown ? { shown } : {}),
    theme: () => ({ colorScheme: 'dark', tokens: { '--bg-app': '#000' } }),
    onReady: (at) => ready.push(at),
    onPaint: () => undefined,
    onFailed: () => undefined,
    onLeaving: () => void left.push(true),
    now: () => clock,
    ...extra,
  })
  const send = (data: unknown, source: MessageEventSource = frame) =>
    host.receive({ source, data } as unknown as MessageEvent)
  const settle = () => new Promise((resolve) => setTimeout(resolve, 0))
  return {
    host,
    posted,
    called,
    toasts,
    ready,
    left,
    followed,
    focusedTabs,
    shownItems,
    quotes,
    openedLinks,
    send,
    settle,
    tick: (ms: number) => (clock += ms),
    detach: () => void (source = null),
  }
}

test('the frame is answered hello with the theme and its workspace; a stranger is not heard', () => {
  const { posted, send } = harness()
  send({ se: 1, kind: 'evt', event: 'ready' }, stranger)
  send({ se: 2, kind: 'evt', event: 'ready' })
  assert.deepEqual(posted, [])
  send({ se: 1, kind: 'evt', event: 'ready' })
  assert.deepEqual(posted, [
    {
      se: 1,
      kind: 'evt',
      event: 'hello',
      payload: {
        theme: { colorScheme: 'dark', tokens: { '--bg-app': '#000' } },
        locale: 'en-GB',
        client: 'desktop',
        workspaceId: 'ws-1',
      },
    },
  ])
})

test('a panel opened with an argument has it in hello, and hears a later one as open', () => {
  let args: unknown = { card: 'c-7' }
  const { host, posted, send } = harness({}, undefined, { args: () => args as never })
  // Before hello, a new argument is left for hello to read.
  args = { card: 'c-8' }
  assert.equal(host.open({ card: 'c-8' }), false)
  assert.equal(posted.length, 0)
  send({ se: 1, kind: 'evt', event: 'ready' })
  assert.deepEqual((posted[0]?.payload as Record<string, unknown>).args, { card: 'c-8' })
  assert.equal(host.open({ card: 'c-9' }), true)
  assert.deepEqual(posted[1], { se: 1, kind: 'evt', event: 'open', payload: { args: { card: 'c-9' } } })
})

test('a panel opened with no argument is sent hello without one', () => {
  const { posted, send } = harness({}, undefined, { args: () => undefined })
  send({ se: 1, kind: 'evt', event: 'ready' })
  assert.equal('args' in (posted[0]?.payload as Record<string, unknown>), false)
})

test('a host call goes to the Studio, its result or its refusal back to the frame', async () => {
  const { posted, called, send, settle } = harness({
    'files.read': { ok: false, code: 'not_permitted', message: 'Not approved.' },
  })
  send({ se: 1, kind: 'req', id: 1, method: 'workspace.list', params: {} })
  send({ se: 1, kind: 'req', id: 2, method: 'files.read', params: { path: 'a' } })
  await settle()
  assert.deepEqual(called, ['workspace.list', 'files.read'])
  assert.deepEqual(posted, [
    { se: 1, kind: 'res', id: 1, result: { from: 'workspace.list' } },
    { se: 1, kind: 'res', id: 2, error: { code: 'not_permitted', message: 'Not approved.', retryable: false } },
  ])
})

test('a client method is carried out in the window only once the Studio admitted it', async () => {
  const { posted, toasts, send, settle } = harness({
    'doors.open': { ok: false, code: 'approval_required', message: 'Not approved.' },
  })
  send({ se: 1, kind: 'req', id: 1, method: 'toast', params: { tone: 'good', message: 'Hi' } })
  send({ se: 1, kind: 'req', id: 2, method: 'doors.open', params: { id: 'deck' } })
  await settle()
  assert.deepEqual(toasts, [{ tone: 'good', message: 'Hi' }])
  const byId = (id: number) => posted.find((message) => message.id === id)
  assert.deepEqual(byId(1), { se: 1, kind: 'res', id: 1, result: { ok: true } })
  assert.equal((byId(2)!.error as { code: string }).code, 'approval_required')
})

test('only a surface that the person can see brings a chat or a file to the front', async () => {
  const focusParams = { workspaceId: 'ws-1', kind: 'chat', id: 'agent-1' }
  const request = (id: number) => ({ se: 1, kind: 'req', id, method: 'tabs.focus', params: focusParams })
  const answers = { 'tabs.focus': { ok: true, result: null } } satisfies Record<string, StudioExtensionCallAnswer>

  // In sight, and pressed: the window moves.
  let visible = true
  const seen = harness(answers, () => visible, { activated: () => true })
  seen.send(request(1))
  await seen.settle()
  assert.deepEqual(seen.focusedTabs, [focusParams])
  assert.deepEqual(seen.posted.at(-1), { se: 1, kind: 'res', id: 1, result: { focused: true } })

  // The same surface out of sight (a hidden tab, a door that closed): it
  // answers false, and the window is never asked.
  visible = false
  seen.tick(EXTENSION_FRAME_PRESS_COOLDOWN_MS)
  seen.send(request(2))
  await seen.settle()
  assert.equal(seen.focusedTabs.length, 1)
  assert.deepEqual(seen.posted.at(-1), { se: 1, kind: 'res', id: 2, result: { focused: false } })

  // A host that cannot tell whether its surface is seen takes it to be hidden.
  const unknown = harness(answers, undefined, { activated: () => true })
  unknown.send(request(1))
  await unknown.settle()
  assert.deepEqual(unknown.focusedTabs, [])
  assert.deepEqual(unknown.posted.at(-1), { se: 1, kind: 'res', id: 1, result: { focused: false } })
})

test('a chat is brought to the front at an item, and the answer says whether the chat holds it', async () => {
  const answers = { 'tabs.focus': { ok: true, result: null } } satisfies Record<string, StudioExtensionCallAnswer>
  let visible = true
  const seen = harness(answers, () => visible, { activated: () => true })
  const focus = async (id: number, params: Record<string, unknown>) => {
    seen.tick(EXTENSION_FRAME_PRESS_COOLDOWN_MS)
    seen.send({ se: 1, kind: 'req', id, method: 'tabs.focus', params: { workspaceId: 'ws-1', ...params } })
    await seen.settle()
    return seen.posted.at(-1) as { result?: unknown; error?: { code: string } }
  }
  const step = { kind: 'chat', id: 'agent-1', item: 'toolu_1' }
  assert.deepEqual((await focus(1, step)).result, { focused: true, found: true })
  assert.deepEqual((await focus(2, { ...step, item: 'lost' })).result, { focused: true, found: false })
  assert.deepEqual((await focus(3, { ...step, id: 'gone' })).result, { focused: false })
  assert.deepEqual(seen.shownItems[0], { workspaceId: 'ws-1', id: 'agent-1', item: 'toolu_1' })
  for (const [index, bad] of [
    { ...step, item: '' },
    { ...step, item: 4 },
    { ...step, kind: 'file' },
  ].entries())
    assert.equal((await focus(10 + index, bad)).error?.code, 'invalid_params')
  visible = false
  assert.deepEqual((await focus(20, step)).result, { focused: false })
  assert.equal(seen.shownItems.length, 2)
})

test('a quote goes into a chat from a press alone, and one that is too long is refused', async () => {
  const answers = { 'chat.quote': { ok: true, result: null } } satisfies Record<string, StudioExtensionCallAnswer>
  let pressed = false
  const seen = harness(answers, () => true, { activated: () => pressed })
  const quote = async (id: number, params: Record<string, unknown>) => {
    seen.tick(EXTENSION_FRAME_PRESS_COOLDOWN_MS)
    seen.send({
      se: 1,
      kind: 'req',
      id,
      method: 'chat.quote',
      params: { workspaceId: 'ws-1', id: 'agent-1', ...params },
    })
    await seen.settle()
    return seen.posted.at(-1) as { result?: unknown; error?: { code: string } }
  }
  assert.equal((await quote(1, { text: 'Words' })).error?.code, 'not_permitted')
  pressed = true
  assert.deepEqual((await quote(2, { text: 'Words' })).result, { quoted: true })
  assert.deepEqual(seen.quotes, [{ workspaceId: 'ws-1', id: 'agent-1', text: 'Words' }])
  assert.equal((await quote(3, { text: 'x'.repeat(8001) })).error?.code, 'invalid_params')
  assert.equal((await quote(4, { text: ' ' })).error?.code, 'invalid_params')
  assert.equal(seen.quotes.length, 1)
})

test('a file is brought to the front at a line and a column, which are whole numbers from 1', async () => {
  const answers = { 'tabs.focus': { ok: true, result: null } } satisfies Record<string, StudioExtensionCallAnswer>
  const seen = harness(answers, () => true, { activated: () => true })
  // Each one a second after the last, as presses a second apart would be.
  const focus = (id: number, params: Record<string, unknown>) => {
    seen.tick(EXTENSION_FRAME_PRESS_COOLDOWN_MS)
    seen.send({ se: 1, kind: 'req', id, method: 'tabs.focus', params: { workspaceId: 'ws-1', ...params } })
  }

  focus(1, { kind: 'file', id: 'src/app.ts', line: 42, column: 7 })
  focus(2, { kind: 'file', id: 'src/app.ts', line: 3 })
  await seen.settle()
  assert.deepEqual(seen.focusedTabs, [
    { workspaceId: 'ws-1', kind: 'file', id: 'src/app.ts', line: 42, column: 7 },
    { workspaceId: 'ws-1', kind: 'file', id: 'src/app.ts', line: 3 },
  ])

  const refused = [
    { kind: 'file', id: 'src/app.ts', line: 0 },
    { kind: 'file', id: 'src/app.ts', line: 2.5 },
    { kind: 'file', id: 'src/app.ts', line: '4' },
    { kind: 'file', id: 'src/app.ts', line: 4, column: -1 },
    { kind: 'file', id: 'src/app.ts', column: 4 },
    { kind: 'chat', id: 'agent-1', line: 4 },
  ]
  refused.forEach((params, index) => focus(10 + index, params))
  await seen.settle()
  assert.equal(seen.focusedTabs.length, 2, 'a refused position moves nothing')
  for (const index of refused.keys()) {
    const answer = seen.posted.find((message) => message.id === 10 + index) as { error?: { code: string } }
    assert.equal(answer.error?.code, 'invalid_params')
  }
})

test('a surface is seen only when its window is on screen and its box is drawn, in a layer that is not hidden or inert', () => {
  const element = (overrides: Partial<ShownElement> & { hiddenAbove?: boolean; size?: number } = {}) => {
    const { hiddenAbove = false, size = 100, ...rest } = overrides
    return {
      isConnected: true,
      ownerDocument: { visibilityState: 'visible' },
      closest: () => (hiddenAbove ? ({} as Element) : null),
      getBoundingClientRect: () => ({ width: size, height: size }) as DOMRect,
      checkVisibility: () => true,
      ...rest,
    } as ShownElement
  }
  assert.equal(frameShownToPerson(element()), true)
  assert.equal(frameShownToPerson(null), false)
  assert.equal(frameShownToPerson(element({ isConnected: false })), false, 'a surface taken out of the page')
  assert.equal(
    frameShownToPerson(element({ ownerDocument: { visibilityState: 'hidden' } })),
    false,
    'a minimized window',
  )
  assert.equal(frameShownToPerson(element({ hiddenAbove: true })), false, 'under an open door, or in a layer behind')
  assert.equal(frameShownToPerson(element({ size: 0 })), false, 'a closed pane, or a tab that is not drawn')
  assert.equal(frameShownToPerson(element({ checkVisibility: () => false })), false, 'an invisible layer')
})

test('one of Studio’s events is followed once the Studio admitted it, once per event, and stopped with the frame', async () => {
  const { host, posted, followed, send, settle } = harness({
    'events.subscribe': { ok: true, result: null },
  })
  send({ se: 1, kind: 'req', id: 1, method: 'events.subscribe', params: { event: 'workspace.created' } })
  send({ se: 1, kind: 'req', id: 2, method: 'events.subscribe', params: { event: 'workspace.created' } })
  await settle()
  assert.deepEqual(
    followed.map((entry) => entry.event),
    ['workspace.created'],
  )
  followed[0]!.deliver({ workspaceId: 'ws-2' })
  assert.deepEqual(posted.at(-1), {
    se: 1,
    kind: 'evt',
    event: 'studio',
    payload: { event: 'workspace.created', payload: { workspaceId: 'ws-2' } },
  })
  host.dispose()
  assert.equal(followed[0]!.stopped, true)
})

test('an event the Studio refused is not followed', async () => {
  const { posted, followed, send, settle } = harness({
    'events.subscribe': { ok: false, code: 'not_permitted', message: 'Not approved for "conversation:read".' },
  })
  send({ se: 1, kind: 'req', id: 1, method: 'events.subscribe', params: { event: 'agent.status.changed' } })
  await settle()
  assert.deepEqual(followed, [])
  assert.equal((posted.at(-1)!.error as { code: string }).code, 'not_permitted')
})

test('a frame is held to its budget: a message too large, and too many in ten seconds', async () => {
  const { posted, called, send, settle, tick } = harness()
  send({ se: 1, kind: 'req', id: 1, method: 'workspace.list', params: { padding: 'x'.repeat(70_000) } })
  for (let id = 2; id <= EXTENSION_FRAME_RATE_LIMIT.maxMessages + 2; id += 1)
    send({ se: 1, kind: 'req', id, method: 'workspace.list', params: {} })
  await settle()
  const codes = posted.map((message) => (message.error as { code?: string } | undefined)?.code ?? 'ok')
  assert.equal(codes[0], 'too_large')
  assert.equal(codes.filter((code) => code === 'rate_limited').length, 2)
  assert.equal(called.length, EXTENSION_FRAME_RATE_LIMIT.maxMessages - 1)
  tick(EXTENSION_FRAME_RATE_LIMIT.perMs + 1)
  send({ se: 1, kind: 'req', id: 999, method: 'workspace.list', params: {} })
  await settle()
  assert.equal(called.length, EXTENSION_FRAME_RATE_LIMIT.maxMessages)
})

test('a cancelled call is not answered, readiness is reported, and nothing is sent once disposed', async () => {
  const { host, posted, ready, send, settle } = harness()
  send({ se: 1, kind: 'req', id: 1, method: 'workspace.list', params: {} })
  send({ se: 1, kind: 'cancel', id: 1 })
  send({ se: 1, kind: 'evt', event: 'surface.ready', payload: { at: 1234 } })
  await settle()
  assert.deepEqual(posted, [])
  assert.deepEqual(ready, [1234])
  host.dispose()
  host.push('outlook', { sunny: true })
  host.sendTheme()
  assert.deepEqual(posted, [])
})

test('a cancel counts only for a call still waiting, and is forgotten once the call is answered', async () => {
  const { posted, send, settle } = harness()
  send({ se: 1, kind: 'cancel', id: 7 })
  send({ se: 1, kind: 'req', id: 7, method: 'workspace.list', params: {} })
  await settle()
  assert.equal(posted.length, 1, 'a cancel sent before its call does not swallow the answer')
  send({ se: 1, kind: 'req', id: 8, method: 'workspace.list', params: {} })
  send({ se: 1, kind: 'cancel', id: 8 })
  await settle()
  send({ se: 1, kind: 'req', id: 8, method: 'workspace.list', params: {} })
  await settle()
  assert.deepEqual(
    posted.map((message) => message.id),
    [7, 8],
    'the id is answered again once reused',
  )
})

test('a frame whose document unloads loses the bridge at once', async () => {
  const { posted, called, left, send, settle } = harness()
  send({ se: 1, kind: 'evt', event: 'leaving' })
  assert.deepEqual(left, [true])
  send({ se: 1, kind: 'req', id: 1, method: 'workspace.list', params: {} })
  send({ se: 1, kind: 'evt', event: 'ready' })
  await settle()
  assert.deepEqual(called, [])
  assert.deepEqual(posted, [])
})

test('a custom editor’s edits are answered by the window’s document, never sent to the Studio', async () => {
  const posted: Array<Record<string, unknown>> = []
  const called: string[] = []
  const flushed: Array<[number, boolean]> = []
  let saves = 0
  let readied = 0
  const host = createExtensionFrameHost({
    source: () => frame,
    post: (message) => posted.push(message as Record<string, unknown>),
    workspaceId: 'ws-1',
    document: {
      applyEdit: (params) =>
        (params as { baseVersion: number }).baseVersion === 2
          ? { ok: true }
          : { ok: false, code: 'conflict', message: 'Changed outside.', document: { version: 2 } },
      flushed: (id, ok) => void flushed.push([id, ok]),
      save: () => void (saves += 1),
    },
    onFrameReady: () => void (readied += 1),
    call: async (method) => {
      called.push(method)
      return { ok: true, result: null }
    },
    client: {
      toast: () => undefined,
      chatDraft: async () => ({}),
      openDoor: () => false,
      focusTab: () => false,
      showChatItem: async () => false,
      quoteInChat: async () => false,
      openLink: async () => false,
      followStudioEvent: () => () => undefined,
    },
    theme: () => ({ colorScheme: 'dark', tokens: {} }),
    onReady: () => undefined,
    onPaint: () => undefined,
    onFailed: () => undefined,
  })
  const send = (data: unknown) => host.receive({ source: frame, data } as unknown as MessageEvent)
  send({ se: 1, kind: 'evt', event: 'ready' })
  assert.equal(readied, 1)
  // An edit far past a frame's 64 KiB message: a document travels whole.
  const big = 'x'.repeat(200 * 1024)
  send({
    se: 1,
    kind: 'req',
    id: 1,
    method: 'document.applyEdit',
    params: { baseVersion: 2, content: { kind: 'text', text: big } },
  })
  send({
    se: 1,
    kind: 'req',
    id: 2,
    method: 'document.applyEdit',
    params: { baseVersion: 1, content: { kind: 'text', text: 'y' } },
  })
  send({ se: 1, kind: 'evt', event: 'document.flushed', payload: { id: 7, ok: true } })
  send({ se: 1, kind: 'evt', event: 'document.save', payload: {} })
  host.sendDocument({ version: 3 })
  assert.deepEqual(called, [])
  assert.deepEqual(posted.slice(1), [
    { se: 1, kind: 'res', id: 1, result: null },
    {
      se: 1,
      kind: 'res',
      id: 2,
      error: { code: 'conflict', message: 'Changed outside.', retryable: false, document: { version: 2 } },
    },
    { se: 1, kind: 'evt', event: 'document', payload: { version: 3 } },
  ])
  assert.deepEqual(flushed, [[7, true]])
  assert.equal(saves, 1)
})

test('a frame that is not a custom editor has no document to edit', () => {
  const { posted, called, send } = harness()
  send({
    se: 1,
    kind: 'req',
    id: 1,
    method: 'document.applyEdit',
    params: { baseVersion: 1, content: { kind: 'text', text: 'y' } },
  })
  assert.deepEqual(called, [])
  assert.equal((posted[0]!.error as { code: string }).code, 'unknown_method')
})

test('tabs.focus needs the person’s own activation on the frame, once within the cooldown', async () => {
  const answers = { 'tabs.focus': { ok: true, result: null } } satisfies Record<string, StudioExtensionCallAnswer>
  const focus = (id: number) => ({
    se: 1,
    kind: 'req',
    id,
    method: 'tabs.focus',
    params: { workspaceId: 'ws-1', kind: 'chat', id: 'agent-1' },
  })

  // A frame that draws itself moves the window only while the person's own
  // activation is on it.
  let activated = false
  const page = harness(answers, () => true, { activated: () => activated })
  page.send(focus(1))
  await page.settle()
  assert.deepEqual(page.called, [])
  assert.equal((page.posted.at(-1)!.error as { code: string }).code, 'not_permitted')
  activated = true
  page.send(focus(2))
  await page.settle()
  assert.equal(page.focusedTabs.length, 1)
  assert.deepEqual(page.posted.at(-1), { se: 1, kind: 'res', id: 2, result: { focused: true } })
  // The window cannot see the press inside the frame, only the activation,
  // which lasts a few seconds. So one press is admitted once, and a timer in
  // the frame that calls again within the cooldown is refused.
  page.tick(EXTENSION_FRAME_PRESS_COOLDOWN_MS - 1)
  page.send(focus(3))
  await page.settle()
  assert.equal(page.focusedTabs.length, 1)
  assert.equal((page.posted.at(-1)!.error as { code: string }).code, 'not_permitted')
  page.tick(1)
  page.send(focus(4))
  await page.settle()
  assert.equal(page.focusedTabs.length, 2, 'admitted again once the cooldown has passed')

  // A host that cannot tell takes it that there was no press.
  const unknown = harness(answers, () => true)
  unknown.send(focus(1))
  await unknown.settle()
  assert.deepEqual(unknown.focusedTabs, [])
})

test('links.open opens a web address only just after a press, and refuses any other address', async () => {
  const answers = { 'links.open': { ok: true, result: null } } satisfies Record<string, StudioExtensionCallAnswer>
  const open = (id: number, url: unknown) => ({ se: 1, kind: 'req', id, method: 'links.open', params: { url } })
  let activated = false
  const page = harness(answers, () => true, { activated: () => activated })

  // No press: refused before the Studio is asked, and nothing opens.
  page.send(open(1, 'https://github.com/acme/app/pull/12'))
  await page.settle()
  assert.deepEqual(page.called, [])
  assert.deepEqual(page.openedLinks, [])
  assert.equal((page.posted.at(-1)!.error as { code: string }).code, 'not_permitted')

  // Anything that is not an https or http address is refused, press or not,
  // and does not use up the press.
  activated = true
  for (const [id, url] of [
    [2, 'file:///Users/dev/notes.txt'],
    [3, 'javascript:alert(1)'],
    [4, 'mailto:dev@example.com'],
    [5, 'https://'],
    [6, 42],
  ] as const) {
    page.send(open(id, url))
    await page.settle()
    assert.equal((page.posted.at(-1)!.error as { code: string }).code, 'invalid_params', String(url))
  }
  assert.deepEqual(page.called, [])

  // A press: the Studio admits it, and the window opens it.
  page.send(open(7, 'https://github.com/acme/app/pull/12'))
  await page.settle()
  assert.deepEqual(page.called, ['links.open'])
  assert.deepEqual(page.openedLinks, ['https://github.com/acme/app/pull/12'])
  assert.deepEqual(page.posted.at(-1), { se: 1, kind: 'res', id: 7, result: { opened: true } })

  // The same press does not open a second link.
  page.tick(EXTENSION_FRAME_PRESS_COOLDOWN_MS - 1)
  page.send(open(8, 'http://example.com/'))
  await page.settle()
  assert.equal(page.openedLinks.length, 1)
  assert.equal((page.posted.at(-1)!.error as { code: string }).code, 'not_permitted')
})

test('a door with a sidebar sets its list and selects a row in the window, checked first', async () => {
  const lists: unknown[] = []
  const selected: unknown[] = []
  const { posted, send, settle } = harness({}, undefined, {
    client: {
      toast: () => undefined,
      chatDraft: async () => ({ ok: true }),
      openDoor: () => false,
      focusTab: () => false,
      showChatItem: async () => false,
      quoteInChat: async () => false,
      openLink: async () => false,
      followStudioEvent: () => () => undefined,
      nav: { set: (nav) => lists.push(nav), select: (id) => selected.push(id) },
    },
  })
  const list = {
    items: [{ id: 'b1', label: 'Roadmap', section: 'Boards', menu: [{ id: 'delete', label: 'Delete', danger: true }] }],
    create: { label: 'New board' },
    extra: 'dropped',
  }
  send({ se: 1, kind: 'req', id: 1, method: 'nav.set', params: list })
  send({ se: 1, kind: 'req', id: 2, method: 'nav.select', params: { id: 'b1' } })
  send({ se: 1, kind: 'req', id: 3, method: 'nav.set', params: { items: [{ id: 'x' }] } })
  send({ se: 1, kind: 'req', id: 4, method: 'nav.select', params: { id: null } })
  await settle()
  // Only what the contract names is kept.
  assert.deepEqual(lists, [
    {
      items: [
        { id: 'b1', label: 'Roadmap', section: 'Boards', menu: [{ id: 'delete', label: 'Delete', danger: true }] },
      ],
      selected: null,
      create: { label: 'New board' },
    },
  ])
  assert.deepEqual(selected, ['b1', null])
  const byId = (id: number) => posted.find((message) => message.id === id)
  assert.deepEqual(byId(1)?.result, { ok: true })
  assert.equal((byId(3)?.error as { code: string }).code, 'invalid_params')
  assert.match((byId(3)?.error as { message: string }).message, /items\[0\]\.label/)
})

test('a surface that is not a sidebar door is refused nav.set', async () => {
  const { posted, send, settle } = harness()
  send({ se: 1, kind: 'req', id: 1, method: 'nav.set', params: { items: [] } })
  await settle()
  const error = posted[0]?.error as { code: string; message: string }
  assert.equal(error.code, 'invalid_params')
  assert.match(error.message, /"sidebar": true/)
})

test('a door hears its list used after hello, and what came before hello is held for it', () => {
  const { host, posted, send } = harness()
  host.nav('nav.select', { id: 'b1' })
  host.nav('nav.menu', { id: 'b1', action: 'delete' })
  assert.equal(posted.length, 0)
  send({ se: 1, kind: 'evt', event: 'ready' })
  assert.deepEqual(
    posted.map((message) => [message.event, message.payload]),
    [
      ['hello', posted[0]?.payload],
      ['nav.select', { id: 'b1' }],
      ['nav.menu', { id: 'b1', action: 'delete' }],
    ],
  )
  host.nav('nav.create', {})
  assert.deepEqual(posted.at(-1), { se: 1, kind: 'evt', event: 'nav.create', payload: {} })
})

test('a door’s whole list may be larger than any other frame message', async () => {
  const lists: unknown[] = []
  const { posted, send, settle } = harness({}, undefined, {
    client: {
      toast: () => undefined,
      chatDraft: async () => ({ ok: true }),
      openDoor: () => false,
      focusTab: () => false,
      showChatItem: async () => false,
      quoteInChat: async () => false,
      openLink: async () => false,
      followStudioEvent: () => () => undefined,
      nav: { set: (nav) => lists.push(nav), select: () => undefined },
    },
  })
  const items = Array.from({ length: 900 }, (_, index) => ({
    id: `board-${index}`,
    label: `A board with a long enough name, number ${index}`,
    menu: [
      { id: 'rename', label: 'Rename' },
      { id: 'delete', label: 'Delete', danger: true },
    ],
  }))
  send({ se: 1, kind: 'req', id: 1, method: 'nav.set', params: { items } })
  send({ se: 1, kind: 'req', id: 2, method: 'toast', params: { tone: 'good', message: 'x'.repeat(70 * 1024) } })
  await settle()
  assert.equal(lists.length, 1)
  assert.equal((posted.find((message) => message.id === 2)?.error as { code: string }).code, 'too_large')
})
