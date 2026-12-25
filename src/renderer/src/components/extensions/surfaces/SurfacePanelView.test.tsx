// @vitest-environment jsdom
// A surface panel drawn through the code that every client shares: the
// session subscribes to `surfaces.panel`, its reader takes what comes down,
// and the window's own controls draw it. A real panel (definePanel) stands in
// for the worker behind a client that carries its envelopes as the Studio
// does, so a press goes up as an action, its refusal is shown where the panel
// is, a sentence says why the panel cannot be drawn, and a new viewer's
// snapshot starts it again.

import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, expect, test, vi } from 'vitest'

import {
  Board,
  BoardCard,
  Button,
  Lane,
  Stack,
  action,
  bind,
  call,
  definePanel,
  each,
  type SurfaceInvoker,
} from '../../../../../../packages/extension-sdk/src/surfaces/index'
import type { StudioSurfacePush } from '../../../../../../packages/studio-protocol/src/public'
import { click } from '../components/componentsTestKit'
import { createSurfacePanelSession } from './surfacePanelSession'
import type { SurfacePanelClient } from '../../../../../../packages/surface-reader/src/session'
import { SurfacePanelView } from './SurfacePanelView'

// The window's Studio is looked up by its bridge, for the managed policy.
;(window as unknown as { api?: object }).api ??= {}

let cleanup: (() => void) | null = null
afterEach(() => {
  cleanup?.()
  cleanup = null
})

type Tasks = { lanes: Array<{ key: string; title: string; cards: Array<{ key: string; title: string }> }> }

function tasksPanel() {
  return definePanel<Tasks>({
    id: 'tasks',
    layout: Stack({
      children: [
        Board({
          label: 'Tasks',
          onMove: action('task.move'),
          children: each(
            '/lanes',
            'key',
            Lane({
              laneId: bind('key'),
              title: bind('title'),
              children: each('cards', 'key', BoardCard({ cardId: bind('key'), title: bind('title'), draggable: true })),
            }),
          ),
        }),
        Button({ text: 'Archive', onPress: action('task.archive') }),
      ],
    }),
    load: () => ({
      lanes: [
        { key: 'todo', title: 'To do', cards: [{ key: 'a', title: 'Alpha' }] },
        { key: 'done', title: 'Done', cards: [] },
      ],
    }),
    actions: {
      'task.archive': ({ edit }) => edit.refuse('Nothing is done yet.'),
      'task.move': ({ edit }) => edit.refuse('That task or its lane is gone.'),
    },
  })
}

/** A client that carries a panel's envelopes as a Studio does: a viewer per subscription, under an id of its own. */
function studioOver(panel: ReturnType<typeof tasksPanel>) {
  const owner: SurfaceInvoker = { clientId: 'owner', grants: ['extension:read', 'extension:operate'] }
  let listener: ((payload: StudioSurfacePush) => void) | null = null
  const subscriptions: unknown[] = []
  const actions: Array<{ viewer: string; commandId: unknown }> = []
  let made = 0
  let current = ''
  const subscribeViewer = (workspaceId: string | null) => {
    const id = `viewer-${(made += 1)}`
    current = id
    void panel.server.subscribe({
      id,
      workspaceId,
      invoker: owner,
      send: (down) => listener?.({ type: 'down', viewer: id, down }),
      close: () => undefined,
    })
  }
  const client = {
    supports: () => true,
    subscribe(_topic: string, params: { workspaceId: string | null }, heard: { onPayload(payload: never): void }) {
      subscriptions.push(structuredClone(params))
      listener = heard.onPayload as (payload: StudioSurfacePush) => void
      subscribeViewer(params.workspaceId)
      return () => panel.server.unsubscribe(current)
    },
    async request(method: string, params: { viewer: string; up: never; commandId?: unknown }) {
      if (method === 'surfaces.act') actions.push({ viewer: params.viewer, commandId: params.commandId })
      if (method === 'surfaces.act' && params.viewer === current)
        await panel.server.receive(params.viewer, params.up, owner)
      return {}
    },
  } as unknown as SurfacePanelClient
  return {
    client,
    /** The Studio says the panel cannot be drawn now. */
    unavailable: (message: string) => {
      panel.server.unsubscribe(current)
      listener?.({ type: 'unavailable', message })
    },
    /** The worker runs again: a new viewer, which is sent a fresh snapshot. */
    again: () => subscribeViewer(null),
    /** An envelope as a hostile Studio might send it, under any viewer id. */
    send: (payload: StudioSurfacePush) => listener?.(payload),
    subscriptions,
    actions,
  }
}

async function settle(panel: ReturnType<typeof tasksPanel>): Promise<void> {
  await act(async () => {
    await panel.settled()
    await new Promise((resolve) => setTimeout(resolve, 80))
  })
}

test('a surface panel is drawn, refused and started again through the code that every client shares', async () => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  const panel = tasksPanel()
  const studio = studioOver(panel)
  const session = createSurfacePanelSession({
    client: studio.client,
    panel: { extensionId: 'local.tasks', panelId: 'tasks', workspaceId: null },
    openUrl: () => undefined,
    openChat: () => true,
    quoteInChat: () => true,
    openFile: () => undefined,
  })
  const host = document.createElement('div')
  document.body.appendChild(host)
  const root: Root = createRoot(host)
  act(() => root.render(<SurfacePanelView session={session} openLink={() => undefined} locale="en" />))
  cleanup = () => {
    act(() => root.unmount())
    session.close()
    host.remove()
  }
  await settle(panel)
  expect(host.textContent).toContain('Alpha')
  expect(host.textContent).toContain('Done')

  // A press goes up as an action, and the panel's refusal is shown where the panel is.
  const archive = [...host.querySelectorAll('button')].find((button) => button.textContent === 'Archive')!
  act(() => click(archive))
  await settle(panel)
  expect(host.textContent).toContain('Nothing is done yet.')

  // The worker stopped: one sentence says so, over the panel as it was, which answers nothing.
  act(() => studio.unavailable('Extension "local.tasks" was switched off, so it stopped.'))
  expect(host.textContent).toContain('" was switched off, so it stopped.')
  expect(host.textContent).not.toContain('Nothing is done yet.')

  // It runs again: the new viewer's snapshot draws the panel afresh.
  act(() => studio.again())
  await settle(panel)
  expect(host.textContent).toContain('Alpha')
  expect(host.textContent).not.toContain('switched off')
})

test('a press is sent with its own command id even where randomUUID is missing, as in a tab over plain HTTP', async () => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  const randomUUID = Object.getOwnPropertyDescriptor(globalThis.crypto, 'randomUUID')
  Object.defineProperty(globalThis.crypto, 'randomUUID', { value: undefined, configurable: true })
  const panel = tasksPanel()
  const studio = studioOver(panel)
  const session = createSurfacePanelSession({
    client: studio.client,
    panel: { extensionId: 'local.tasks', panelId: 'tasks', workspaceId: null },
    openUrl: () => undefined,
    openChat: () => true,
    quoteInChat: () => true,
    openFile: () => undefined,
  })
  const host = document.createElement('div')
  document.body.appendChild(host)
  const root: Root = createRoot(host)
  act(() => root.render(<SurfacePanelView session={session} openLink={() => undefined} locale="en" />))
  cleanup = () => {
    act(() => root.unmount())
    session.close()
    host.remove()
    if (randomUUID) Object.defineProperty(globalThis.crypto, 'randomUUID', randomUUID)
    else delete (globalThis.crypto as { randomUUID?: unknown }).randomUUID
  }
  expect(globalThis.crypto.randomUUID).toBeUndefined()
  await settle(panel)

  const archive = () => [...host.querySelectorAll('button')].find((button) => button.textContent === 'Archive')!
  act(() => click(archive()))
  await settle(panel)
  act(() => click(archive()))
  await settle(panel)
  expect(host.textContent).toContain('Nothing is done yet.')
  const [first, second] = studio.actions.map((sent) => sent.commandId)
  expect(first).toMatch(/^[0-9a-f]{24}$/)
  expect(second).toMatch(/^[0-9a-f]{24}$/)
  expect(second).not.toBe(first)
})

test('a panel that stopped is tried again by subscribing afresh with the newest args, and a new viewer must start with a snapshot', async () => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  const panel = tasksPanel()
  const studio = studioOver(panel)
  const session = createSurfacePanelSession({
    client: studio.client,
    panel: { extensionId: 'local.tasks', panelId: 'tasks', workspaceId: null, args: 'first' },
    openUrl: () => undefined,
    openChat: () => true,
    quoteInChat: () => true,
    openFile: () => undefined,
  })
  const host = document.createElement('div')
  document.body.appendChild(host)
  const root: Root = createRoot(host)
  act(() => root.render(<SurfacePanelView session={session} openLink={() => undefined} locale="en" />))
  cleanup = () => {
    act(() => root.unmount())
    session.close()
    host.remove()
  }
  await settle(panel)
  expect(host.textContent).toContain('Alpha')

  // An envelope under a viewer id that the reader does not hold, which does not create the surface, is refused.
  act(() =>
    studio.send({
      type: 'down',
      viewer: 'made-up',
      down: { surface: 'tasks', revision: 9, appliedEdit: 0, messages: [] },
    }),
  )
  expect(host.textContent).toContain('This window couldn’t read what the panel sent.')

  // The person tries again: a fresh subscription, with the args that the panel was opened with last.
  act(() => session.reopen('second'))
  const again = [...host.querySelectorAll('button')].find((button) => button.textContent === 'Try again')!
  expect(again).toBeTruthy()
  act(() => click(again))
  await settle(panel)
  expect(studio.subscriptions.at(-1)).toMatchObject({ args: 'second' })
  expect(host.textContent).not.toContain('could not read')
  expect(host.textContent).toContain('Alpha')
})

test('a chat that this window cannot show is said in a sentence where the panel is, and one that it shows is brought forward', async () => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  const panel = definePanel({
    id: 'tasks',
    layout: Button({ text: 'Open its chat', onPress: call('openChat', { id: 'agent-9' }) }),
  }) as unknown as ReturnType<typeof tasksPanel>
  // A press is the person's only once its control has stood still for a moment.
  let now = 1000
  vi.spyOn(performance, 'now').mockImplementation(() => now)
  const studio = studioOver(panel)
  const asked: string[] = []
  let held: boolean | 'no-item' = false
  const session = createSurfacePanelSession({
    client: studio.client,
    panel: { extensionId: 'local.tasks', panelId: 'tasks', workspaceId: null },
    openUrl: () => undefined,
    openChat: (chat) => {
      asked.push(chat.id)
      return held
    },
    quoteInChat: () => 'too-long' as const,
    openFile: () => undefined,
  })
  const host = document.createElement('div')
  document.body.appendChild(host)
  const root: Root = createRoot(host)
  act(() => root.render(<SurfacePanelView session={session} openLink={() => undefined} locale="en" />))
  cleanup = () => {
    act(() => root.unmount())
    session.close()
    host.remove()
    vi.restoreAllMocks()
  }
  await settle(panel)
  now += 600
  const button = () => [...host.querySelectorAll('button')].find((each) => each.textContent === 'Open its chat')!
  act(() => click(button()))
  expect(asked).toEqual(['agent-9'])
  expect(host.textContent).toContain('That chat isn’t open in this window.')

  // The chat came forward, but does not hold the place that the press named.
  held = 'no-item'
  now += 600
  act(() => click(button()))
  expect(host.textContent).toContain('That part of the chat isn’t there any more.')

  held = true
  now += 600
  act(() => click(button()))
  expect(asked).toEqual(['agent-9', 'agent-9', 'agent-9'])
  expect(session.state().refused).toBeNull()
})
