import { afterEach, expect, test, vi } from 'vitest'
import { JSDOM } from 'jsdom'
import React from 'react'

import {
  chatActionCommands,
  chatActionsOffered,
  type ChatActionCapabilities,
} from '../../../../../../packages/conversation-timeline/src/public'
import type { ConversationRewindInput } from '../../../../../shared/conversation-runtime'
import type { TranscriptEntry } from './conversationProjection'
import type { ChatActionsModel } from './chatActions'
import type { ConversationTransport } from './conversationTransport'
import type { ForkFromHereTarget } from './forkFromHere'
import type { ConversationCommand } from '../../../../../shared/conversation/commands'
import { installStudioLoopback } from '../../../../../../tests/studio-chat-loopback'

// The "+" menu's "This chat" group and the Actions card, per runtime: each
// shows only what the chat's agent CLI has in the app (the capabilities its
// provider declares today), Compact and Hand off are one click, Fork from…
// and Rewind to… slide to the person's messages and run the messages' own
// Fork from here and Edit from here, and the card's Fork opens the "+" at
// its page.

/** What each runtime's provider declares, as far as the actions read it. */
const RUNTIMES: Record<string, { cli: string; capabilities: ChatActionCapabilities }> = {
  'Claude Code': { cli: 'claude-code', capabilities: { handoff: true, fork: true, rewind: true, sideQuestion: true } },
  Codex: { cli: 'codex', capabilities: { fork: true } },
  'an ACP agent': { cli: 'opencode', capabilities: { fork: true } },
}

const entries: TranscriptEntry[] = [
  { kind: 'user', id: 'u1', seq: 1, text: 'Rename the product everywhere', createdAt: Date.now() - 60_000 },
  { kind: 'assistant', turnId: 't1', text: 'Done.', reasoning: '', status: 'complete' },
  { kind: 'user', id: 'u2', seq: 3, text: 'Open the PR when the tests pass', createdAt: Date.now() },
  { kind: 'assistant', turnId: 't2', text: 'Opened.', reasoning: '', status: 'complete' },
]

const cleanups: Array<() => Promise<void>> = []
afterEach(async () => {
  while (cleanups.length) await cleanups.pop()!()
})

type Calls = {
  compact: number
  handoff: number
  forks: ForkFromHereTarget[]
  rewinds: ConversationRewindInput[]
  allActions: number
  menuAt: string[]
  commands: string[]
}

async function mount(
  runtime: keyof typeof RUNTIMES,
  options: { running?: boolean; terminal?: boolean; commands?: ConversationCommand[] } = {},
) {
  const dom = new JSDOM('<!doctype html><body></body>', { url: 'http://localhost', pretendToBeVisual: true })
  const previous = Object.getOwnPropertyDescriptors(globalThis)
  const globals = {
    window: dom.window,
    document: dom.window.document,
    navigator: dom.window.navigator,
    HTMLElement: dom.window.HTMLElement,
    HTMLInputElement: dom.window.HTMLInputElement,
    Element: dom.window.Element,
    Node: dom.window.Node,
    MouseEvent: dom.window.MouseEvent,
    KeyboardEvent: dom.window.KeyboardEvent,
    MutationObserver: dom.window.MutationObserver,
    getComputedStyle: dom.window.getComputedStyle.bind(dom.window),
    requestAnimationFrame: dom.window.requestAnimationFrame.bind(dom.window),
    cancelAnimationFrame: dom.window.cancelAnimationFrame.bind(dom.window),
    IS_REACT_ACT_ENVIRONMENT: true,
  }
  Object.assign(globalThis, globals)
  Object.assign(dom.window, { api: { platform: 'darwin' } })
  await installStudioLoopback(dom.window as unknown as { api: Record<string, unknown> }).welcomed()
  const { act } = await import('react')
  const { createRoot } = await import('react-dom/client')
  const { ChatActionsCard, chatActionsMenuSection } = await import('./chatActions')
  const { ComposerPlusMenu } = await import('../../workspace/agentComposer/ComposerPlusMenu')
  const { ConversationLinkProvider } = await import('./conversationLinks')
  const { ConversationTransportProvider, useConversationTransport } = await import('./conversationTransport')
  const { ConfirmDialogProvider } = await import('../../ui/ConfirmDialog')

  const calls: Calls = { compact: 0, handoff: 0, forks: [], rewinds: [], allActions: 0, menuAt: [], commands: [] }
  const { cli, capabilities } = RUNTIMES[runtime]
  const offered = chatActionsOffered({
    cli,
    capabilities,
    operate: true,
    carries: { terminal: options.terminal ?? false },
  })
  const model: ChatActionsModel = {
    offered,
    entries,
    commands: chatActionCommands(options.commands ?? [], offered),
    onCommand: (command) => void calls.commands.push(command.name),
    running: options.running ?? false,
    contextPercent: 68,
    compactDisabled: false,
    onCompact: () => void calls.compact++,
    onHandoff: () => void calls.handoff++,
    onFork: async (target) => void calls.forks.push(target),
    canRestoreFiles: () => false,
    onRestoreDraft: vi.fn(),
    onSideQuestion: vi.fn(),
    onTerminal: vi.fn(),
    onAllActions: () => void calls.allActions++,
  }
  function WithRewind({ children }: { children: React.ReactNode }) {
    const local = useConversationTransport()
    const transport: ConversationTransport = {
      ...local,
      rewind: async (input) => {
        calls.rewinds.push(input)
        return { ok: true }
      },
    }
    return <ConversationTransportProvider value={transport}>{children}</ConversationTransportProvider>
  }
  const section = chatActionsMenuSection(model)
  const host = dom.window.document.createElement('div')
  dom.window.document.body.appendChild(host)
  const root = createRoot(host)
  const menuRef = React.createRef<import('../../workspace/agentComposer/ComposerPlusMenu').ComposerPlusMenuHandle>()
  let cardOpen = false
  const render = () =>
    root.render(
      <ConfirmDialogProvider>
        <ConversationLinkProvider
          viewKey="view"
          workspaceId="actions-test"
          workspaceRoot="/workspace/app"
          cwd="/workspace/app"
          agentId="agent"
        >
          <WithRewind>
            {cardOpen ? (
              <ChatActionsCard
                model={model}
                onClose={() => {
                  cardOpen = false
                  render()
                }}
                onOpenMenuAt={(page) => {
                  calls.menuAt.push(page)
                  menuRef.current?.openAt([page])
                }}
              />
            ) : null}
            <ComposerPlusMenu ref={menuRef} placement="top-start" thisChat={section} />
          </WithRewind>
        </ConversationLinkProvider>
      </ConfirmDialogProvider>,
    )
  await act(async () => render())
  const doc = dom.window.document
  const click = async (element: Element | null | undefined) => {
    expect(element, 'the element is there').toBeTruthy()
    await act(async () => (element as HTMLElement).click())
  }
  const settle = async () => act(async () => new Promise((resolve) => setTimeout(resolve, 0)))
  const plus = () => doc.querySelector<HTMLButtonElement>('[data-composer-options="true"]')
  const menu = () => doc.querySelector<HTMLElement>('[role="menu"]')
  const rows = () =>
    Array.from(doc.querySelectorAll<HTMLElement>('[data-chat-actions-menu] [data-chat-action]')).map(
      (row) => row.dataset.chatAction,
    )
  const openCard = async () => {
    cardOpen = true
    await act(async () => render())
  }
  const cardRows = () =>
    Array.from(doc.querySelectorAll<HTMLElement>('[data-chat-action-row]')).map((row) => row.dataset.chatActionRow)
  cleanups.push(async () => {
    await act(async () => root.unmount())
    dom.window.close()
    for (const key of Object.keys(globals)) {
      if (previous[key]) Object.defineProperty(globalThis, key, previous[key])
      else Reflect.deleteProperty(globalThis, key)
    }
  })
  return { doc, calls, click, settle, plus, menu, rows, openCard, cardRows, section, model }
}

test('a Claude Code chat’s "+" has the whole This chat group, Compact saying how full the context is', async () => {
  const view = await mount('Claude Code')
  await view.click(view.plus())
  expect(view.rows()).toEqual(['compact', 'handoff', 'fork', 'rewind', 'all'])
  const compact = view.doc.querySelector('[data-chat-action="compact"]')!
  expect(compact.textContent).toContain('68% of context used')
  // Fork and Rewind slide; Compact and Hand off are one click.
  expect(view.doc.querySelector('[data-chat-action="fork"]')!.getAttribute('aria-haspopup')).toBe('menu')
  expect(view.doc.querySelector('[data-chat-action="handoff"]')!.getAttribute('aria-haspopup')).toBeNull()
})

test('a Codex chat compacts and forks; it has no Hand off or Rewind here', async () => {
  const view = await mount('Codex')
  await view.click(view.plus())
  expect(view.rows()).toEqual(['compact', 'fork', 'all'])
})

test('an ACP agent’s chat forks only: no compaction the app can run', async () => {
  const view = await mount('an ACP agent')
  await view.click(view.plus())
  expect(view.rows()).toEqual(['fork', 'all'])
})

test('a chat with no actions draws no This chat group', async () => {
  const { chatActionsMenuSection } = await import('./chatActions')
  expect(chatActionsMenuSection(null)).toBeNull()
  expect(chatActionsMenuSection({ offered: [] } as unknown as ChatActionsModel)).toBeNull()
})

test('Compact and Hand off run at once and close the menu', async () => {
  const view = await mount('Claude Code')
  await view.click(view.plus())
  await view.click(view.doc.querySelector('[data-chat-action="compact"]'))
  expect(view.calls.compact).toBe(1)
  expect(view.menu()).toBeNull()
  await view.click(view.plus())
  await view.click(view.doc.querySelector('[data-chat-action="handoff"]'))
  expect(view.calls.handoff).toBe(1)
  expect(view.menu()).toBeNull()
})

test('Fork from… lists the person’s messages, newest first, and forks before the one picked', async () => {
  const view = await mount('Codex')
  await view.click(view.plus())
  await view.click(view.doc.querySelector('[data-chat-action="fork"]'))
  const page = view.doc.querySelector('[data-chat-action-page="fork"]')!
  const listed = Array.from(page.querySelectorAll<HTMLElement>('[data-chat-action-message]')).map(
    (row) => row.textContent,
  )
  expect(listed[0]).toContain('Open the PR when the tests pass')
  expect(listed[1]).toContain('Rename the product everywhere')
  await view.click(page.querySelector('[data-chat-action-message="1"]'))
  await view.settle()
  expect(view.menu()).toBeNull()
  expect(view.calls.forks).toHaveLength(1)
  expect(view.calls.forks[0]).toMatchObject({
    side: 'user',
    turnSeq: 1,
    draft: { text: 'Rename the product everywhere' },
  })
})

test('each message on Fork from… and Rewind to… shows its time and its words, and nothing more', async () => {
  const view = await mount('Claude Code')
  for (const verb of ['fork', 'rewind'] as const) {
    await view.click(view.plus())
    await view.click(view.doc.querySelector(`[data-chat-action="${verb}"]`))
    const rows = Array.from(
      view.doc.querySelectorAll<HTMLElement>(`[data-chat-action-page="${verb}"] [data-chat-action-message]`),
    )
    expect(rows).toHaveLength(2)
    for (const row of rows) {
      const time = row.querySelector<HTMLElement>('[data-chat-action-time]')!
      const words = row.querySelector<HTMLElement>('[data-chat-action-text]')!
      expect(time.textContent).toMatch(/\d{1,2}[:.]\d{2}/)
      // The row is the time and the message: no count of the replies that go
      // with it, no label, no second line of any kind. (The longest time on
      // the page sits unseen beside each one, to give the column its width.)
      const seen = Array.from(row.querySelectorAll('span'))
        .filter((span) => span.children.length === 0 && !span.closest('[aria-hidden="true"]'))
        .map((span) => span.textContent)
      expect(seen).toEqual([time.textContent, words.textContent])
    }
    expect(rows.map((row) => row.querySelector('[data-chat-action-text]')!.textContent)).toEqual([
      'Open the PR when the tests pass',
      'Rename the product everywhere',
    ])
    // The "+" again closes the menu, and the next open starts at its first page.
    await view.click(view.plus())
    expect(view.menu()).toBeNull()
  }
})

test('the times on a page line up: each takes the width that the longest one needs', async () => {
  const { messageTimes } = await import('./chatActions')
  const now = new Date(2026, 11, 4, 15, 0).getTime()
  const message = (id: string, createdAt?: number) => ({
    id,
    seq: 1,
    text: id,
    ...(createdAt !== undefined ? { createdAt } : {}),
    entry: { kind: 'user' as const, id, seq: 1, text: id },
  })
  const today = messageTimes([message('a', new Date(2026, 11, 4, 14, 20).getTime())], now)
  const older = messageTimes(
    [
      message('a', new Date(2026, 11, 4, 14, 20).getTime()),
      message('b', new Date(2026, 11, 3, 9, 5).getTime()),
      message('c'),
    ],
    now,
  )
  expect(older.byId.get('b')).toMatch(/^Yesterday /)
  expect(older.byId.get('c')).toBe('')
  expect(older.longest).toBe(older.byId.get('b'))
  expect(today.longest).toBe(today.byId.get('a'))
})

test('Rewind to… asks first, then rewinds the conversation to before the message picked', async () => {
  const view = await mount('Claude Code')
  await view.click(view.plus())
  await view.click(view.doc.querySelector('[data-chat-action="rewind"]'))
  await view.click(view.doc.querySelector('[data-chat-action-page="rewind"] [data-chat-action-message="3"]'))
  await view.settle()
  // The message's own Edit from here dialog: nothing moves until it is accepted.
  expect(view.calls.rewinds).toEqual([])
  // Worded as the rewind the person chose.
  expect(view.doc.body.textContent).toContain('Rewind to before this message?')
  const confirm = Array.from(view.doc.querySelectorAll('button')).filter((button) => button.textContent === 'Rewind')
  await view.click(confirm.at(-1))
  await view.settle()
  expect(view.calls.rewinds).toEqual([
    { key: { workspaceRoot: '/workspace/app', workspaceId: 'actions-test', agentId: 'agent' }, turnSeq: 3 },
  ])
  expect(view.model.onRestoreDraft).toHaveBeenCalledWith(
    expect.objectContaining({ text: 'Open the PR when the tests pass' }),
  )
})

test('while a turn runs, Compact, Fork from… and Rewind to… wait for it', async () => {
  const view = await mount('Claude Code', { running: true })
  await view.click(view.plus())
  const fork = view.doc.querySelector<HTMLButtonElement>('[data-chat-action="fork"]')!
  expect(fork.disabled).toBe(true)
  expect(fork.textContent).toContain('After this turn')
  // A compaction is a turn of its own: it waits too, rather than being refused as busy.
  const compact = view.doc.querySelector<HTMLButtonElement>('[data-chat-action="compact"]')!
  expect(compact.disabled).toBe(true)
  expect(compact.textContent).toContain('After this turn')
})

test('All actions for this chat… opens the card', async () => {
  const view = await mount('Codex')
  await view.click(view.plus())
  await view.click(view.doc.querySelector('[data-chat-action="all"]'))
  expect(view.calls.allActions).toBe(1)
  expect(view.menu()).toBeNull()
})

test('the Actions card lists only what the chat’s runtime has, per runtime', async () => {
  const claude = await mount('Claude Code', { terminal: true })
  await claude.openCard()
  expect(claude.cardRows()).toEqual(['compact', 'handoff', 'fork', 'rewind', 'sideQuestion', 'terminal'])
  const codex = await mount('Codex')
  await codex.openCard()
  expect(codex.cardRows()).toEqual(['compact', 'fork'])
  const acp = await mount('an ACP agent', { terminal: true })
  await acp.openCard()
  expect(acp.cardRows()).toEqual(['fork', 'terminal'])
  // Nothing an agent CLI might offer that the app does not have.
  expect(acp.doc.body.textContent).not.toMatch(/\bnew\b/i)
})

test('the Actions card is as wide as its rows, over the "+" at the left edge, not the whole column', async () => {
  const view = await mount('Claude Code')
  await view.openCard()
  const card = view.doc.querySelector<HTMLElement>('[data-chat-actions-card] [data-chat-pill-card]')!
  expect(card.dataset.chatPillCard).toBe('fit')
  expect(card.className).toContain('w-max')
  expect(card.className).toContain('max-w-[min(440px,100%)]')
  expect(card.className).toContain('left-0')
  expect(card.className).not.toContain('inset-x-0')
})

test('the card’s Fork opens the "+" at its Fork from… page', async () => {
  const view = await mount('Claude Code')
  await view.openCard()
  await view.click(view.doc.querySelector('[data-chat-action-row="fork"]'))
  expect(view.calls.menuAt).toEqual(['chat-actions:fork'])
  expect(view.doc.querySelector('[data-chat-actions-card]')).toBeNull()
  const active = view.doc.querySelector('[data-sliding-menu-page][data-active="true"]')
  expect(active?.getAttribute('data-sliding-menu-page')).toBe('chat-actions:fork')
})

test('the card’s Compact runs it and closes the card', async () => {
  const view = await mount('Codex')
  await view.openCard()
  await view.click(view.doc.querySelector('[data-chat-action-row="compact"]'))
  expect(view.calls.compact).toBe(1)
  expect(view.doc.querySelector('[data-chat-actions-card]')).toBeNull()
})

const AGENT_COMMANDS = [
  { name: 'usage', description: 'Show plan usage', source: 'cli' as const },
  { name: 'compact', description: 'Summarise the conversation', source: 'cli' as const },
  { name: 'deploy', description: 'Ship the site', source: 'custom' as const },
  { name: 'ship', description: 'A skill', source: 'skill' as const },
  { name: 'context', source: 'cli' as const },
]
const commandRows = (doc: Document) =>
  Array.from(doc.querySelectorAll<HTMLElement>('[data-chat-command-row]')).map((row) => row.dataset.chatCommandRow)

test('the card lists the agent’s own commands under the actions, without skills or a second Compact', async () => {
  const view = await mount('Claude Code', { commands: AGENT_COMMANDS })
  await view.openCard()
  expect(view.cardRows()).toEqual(['compact', 'handoff', 'fork', 'rewind', 'sideQuestion'])
  expect(commandRows(view.doc)).toEqual(['context', 'deploy', 'usage'])
  expect(view.doc.querySelector('[data-chat-command-row="usage"]')?.textContent).toBe('/usageShow plan usage')
})

test('picking a command hands it to the composer and closes the card', async () => {
  const view = await mount('Claude Code', { commands: AGENT_COMMANDS })
  await view.openCard()
  await view.click(view.doc.querySelector('[data-chat-command-row="deploy"]'))
  expect(view.calls.commands).toEqual(['deploy'])
  expect(view.doc.querySelector('[data-chat-actions-card]')).toBeNull()
})

test('the card’s search narrows the actions and the commands together', async () => {
  const view = await mount('Claude Code', { commands: AGENT_COMMANDS })
  await view.openCard()
  const search = view.doc.querySelector<HTMLInputElement>('[data-chat-actions-search]')!
  expect(view.doc.activeElement).toBe(search)
  const { act } = await import('react')
  const type = async (value: string) =>
    act(async () => {
      const setter = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(search), 'value')!.set!
      setter.call(search, value)
      search.dispatchEvent(new view.doc.defaultView!.Event('input', { bubbles: true }))
    })
  await type('site')
  expect(view.cardRows()).toEqual([])
  expect(commandRows(view.doc)).toEqual(['deploy'])
  await type('fork')
  expect(view.cardRows()).toEqual(['fork'])
  expect(commandRows(view.doc)).toEqual([])
  await type('zzz')
  expect(view.doc.querySelector('[data-chat-actions-card] [role="status"]')?.textContent).toBe('Nothing matches “zzz”.')
})

test('a chat whose agent lists no commands keeps its title and has no search', async () => {
  const view = await mount('Codex')
  await view.openCard()
  expect(view.doc.querySelector('[data-chat-actions-search]')).toBeNull()
  expect(view.doc.querySelector('[data-chat-actions-card]')?.textContent).toContain('Actions')
})
