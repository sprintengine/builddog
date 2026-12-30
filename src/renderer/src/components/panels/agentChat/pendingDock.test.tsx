import React from 'react'
import { JSDOM } from 'jsdom'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, test, vi } from 'vitest'
import {
  approvalOutsideWorkspace,
  ConversationPendingDock,
  ConversationPermissionCard,
  permissionQuestion,
  ConversationPlanCard,
  ConversationQuestionCard,
  askedInTranscript,
  orderedPendingRequests,
  settledRequestParts,
} from './pendingDock'
import { ResolvedDecisionRow } from './timelineRows'
import { summarizeToolInput } from '../../../../../shared/conversation/approvalSummary'
import type { TranscriptEntry } from './conversationProjection'
import { ConversationLinkProvider } from './conversationLinks'
import { ConversationTransportProvider, studioConversationTransport } from './conversationTransport'
import { chatWelcome } from '../../../../../../tests/chat-welcome'

type Approval = Extract<TranscriptEntry, { kind: 'approval' }>
const request = (requestId: string, extra: Partial<Approval> = {}): Approval => ({
  kind: 'approval',
  requestId,
  status: 'pending',
  action: 'Bash',
  summary: 'git status',
  input: { command: 'git status' },
  ...extra,
})

test('a permission card asks a plain question, with the reason the agent gave', () => {
  const card = (entry: Approval) =>
    renderToStaticMarkup(<ConversationPermissionCard entry={entry} onApprove={() => undefined} busy={false} />)
  // An agent that names a step by its command: said once, below, with no backticks.
  const titled = card(request('titled', { action: 'Run `git status`', summary: 'Run `git status`' }))
  expect(titled).toContain('Run this command?')
  expect(titled).not.toContain('`')
  const reasoned = card(request('why', { input: { command: 'git status', description: 'See what `main` changed' } }))
  expect(reasoned).toContain('See what <code')
  expect(card(request('codex', { summary: 'Needs the network to install' }))).toContain('Needs the network to install')
  expect(permissionQuestion({ action: 'Edit', input: { file_path: '/Users/dev/kit/parser.ts' } })).toBe(
    'Edit parser.ts?',
  )
  expect(permissionQuestion({ action: 'Write', input: {} })).toBe('Write this file?')
  expect(permissionQuestion({ action: 'mcp__linear__create_issue', input: {} })).toBe('Use linear: create issue?')
  expect(permissionQuestion({ action: 'Glob', input: {} })).toBe('Use Glob?')
  expect(permissionQuestion({ action: 'Use Linear', input: {} })).toBe('Use Linear?')
  expect(permissionQuestion({ input: {} })).toBe('Allow this?')
})

test('a card and its settled record show what was asked for as it was written', () => {
  const text = (ui: React.ReactElement) => JSDOM.fragment(renderToStaticMarkup(ui)).textContent!
  const pending = (entry: Approval) =>
    text(<ConversationPermissionCard entry={entry} onApprove={() => undefined} busy={false} />)
  const settled = (entry: Approval) => text(<ResolvedDecisionRow entry={{ ...entry, status: 'approved' }} />)
  for (const path of ['/repo/src/__tests__/a.ts', '/etc/**/keys/**/id', `/repo/${'deep/'.repeat(60)}__init__.py`]) {
    const read = request('read', {
      action: 'Read',
      input: { file_path: path },
      summary: summarizeToolInput('Read', { file_path: path }),
    })
    // Whole on the card and in its record, even where the summary was cut.
    expect(pending(read)).toContain(`Read: ${path}`)
    expect(settled(read)).toContain(`Read: ${path}`)
  }
  const shell = request('shell', {
    input: { command: 'echo `whoami` > __x__' },
    summary: 'Bash: echo `whoami` > __x__',
  })
  // Once, as the command: the same words without their marks are not a reason.
  expect(pending(shell).split('whoami')).toHaveLength(2)
  expect(settled(shell)).toContain('Bash echo `whoami` > __x__')
  // Codex's summary is its reason: the record names the tool and what it did.
  const codex = request('codex', { input: { command: 'npm install' }, summary: 'Needs the network' })
  expect(settled(codex)).toContain('Bash npm install')
  const app = request('app', {
    action: 'Use Linear',
    toolKind: 'mcp',
    input: { server: 'linear', message: 'Create an issue?' },
    summary: 'Create an issue?',
  })
  expect(pending(app)).toContain('Use Linear?Create an issue?')
  expect(settled(app)).toContain('Use Linear: Create an issue?')
})

test('an MCP tool that takes a command is named, and never asked as a command of this chat', () => {
  const input = { command: 'rm -rf /srv/app' }
  expect(permissionQuestion({ action: 'mcp__ssh__exec', input })).toBe('Use ssh: exec?')
  // One whose provider says it is an MCP tool, under a name that does not.
  expect(permissionQuestion({ action: 'ssh_exec', toolKind: 'mcp', input })).toBe('Use ssh_exec?')
  const html = renderToStaticMarkup(
    <ConversationPermissionCard
      entry={request('mcp', { action: 'mcp__ssh__exec', input, summary: 'mcp__ssh__exec: rm -rf /srv/app' })}
      onApprove={() => undefined}
      busy={false}
    />,
  )
  expect(html).toContain('rm -rf /srv/app</pre>')
})

test('the reason for a file change is said over its lines', () => {
  const card = (summary: string) =>
    renderToStaticMarkup(
      <ConversationPermissionCard
        entry={request('patch', {
          action: 'Edit',
          summary,
          input: { edits: [{ path: 'a.txt', oldText: 'before', newText: 'after' }] },
        })}
        onApprove={() => undefined}
        busy={false}
      />,
    )
  expect(card('Outside the sandbox, so it needs you')).toContain('Outside the sandbox, so it needs you')
  expect(card('Edit: a.txt')).not.toContain('Edit: a.txt')
})

test('Escape in the menu closes the menu and leaves the request waiting', async () => {
  const onApprove = vi.fn()
  await mountDock(
    () => undefined,
    <ConversationTransportProvider value={ownerTransport}>
      <ConversationPermissionCard
        entry={request('one')}
        workspaceRoot="/Users/dev/project"
        onApprove={onApprove}
        busy={false}
      />
    </ConversationTransportProvider>,
    async (document, act) => {
      const press = (element: Element) =>
        element.dispatchEvent(
          new document.defaultView!.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }),
        )
      const card = document.querySelector('[role="group"]')!
      const open = () => act(() => document.querySelector<HTMLButtonElement>('[aria-haspopup="menu"]')!.click())
      const menu = () => document.querySelector('[role="menu"]:not([data-leaving])')
      await open()
      await act(() => press(document.querySelector('[role="menuitem"]')!))
      expect(menu()).toBeNull()
      expect(onApprove).not.toHaveBeenCalled()
      // The focus can still be on the card while the menu is open.
      await open()
      await act(() => press(card))
      expect(menu()).toBeNull()
      expect(onApprove).not.toHaveBeenCalled()
      await act(() => press(card))
      expect(onApprove).toHaveBeenCalledExactlyOnceWith('one', false, undefined, 'deny')
    },
  )
})

test('the yes is the filled button, except where the agent rests on no', () => {
  const allow = (entry: Approval) => {
    const html = renderToStaticMarkup(
      <ConversationPermissionCard entry={entry} onApprove={() => undefined} busy={false} />,
    )
    return html.slice(0, html.indexOf('Allow once')).split('<button').at(-1)!
  }
  expect(allow(request('plain'))).toContain('--accent-primary')
  expect(allow(request('risky', { defaultToNo: true }))).not.toContain('--accent-primary')
})

test('the answer that was pressed shows that it is on its way', async () => {
  function Card() {
    const [busy, setBusy] = React.useState(false)
    return <ConversationPermissionCard entry={request('one')} onApprove={() => setBusy(true)} busy={busy} />
  }
  await mountDock(
    () => undefined,
    <Card />,
    async (document, act) => {
      const button = (label: string) =>
        [...document.querySelectorAll<HTMLButtonElement>('button')].find((each) => each.textContent?.trim() === label)!
      await act(() => button('Allow once').click())
      expect(button('Allow once').getAttribute('aria-busy')).toBe('true')
      expect(button('Deny').getAttribute('aria-busy')).toBeNull()
      expect(button('Deny').disabled).toBe(true)
    },
  )
})

test('permission review shows the full command and proposed patch before approval', () => {
  const shell = renderToStaticMarkup(
    <ConversationPermissionCard
      entry={request('shell', {
        summary: 'Run a truncated command…',
        input: { command: 'git diff -- src/example.ts' },
      })}
      onApprove={() => undefined}
      busy={false}
    />,
  )
  expect(shell).toContain('git diff -- src/example.ts')
  const patch = renderToStaticMarkup(
    <ConversationPermissionCard
      entry={request('patch', {
        action: 'Edit',
        input: {
          edits: [
            { path: 'example.txt', patch: '--- a/example.txt\n+++ b/example.txt\n@@ -1 +1 @@\n-before\n+after\n' },
          ],
        },
      })}
      onApprove={() => undefined}
      busy={false}
    />,
  )
  expect(patch).toContain('Changes in example.txt')
  expect(patch).toContain('before')
  expect(patch).toContain('after')
})

test('the shell that wraps a command is not a file outside the chat’s folder, and what it runs still can be', () => {
  const outside = (command: string) =>
    approvalOutsideWorkspace(
      request('shell', { input: { command, cwd: '/Users/dev/project' }, cwd: '/Users/dev/project' }),
      '/Users/dev/project',
    )
  expect(outside(`/bin/zsh -lc 'echo x > codex.txt'`)).toBe(false)
  expect(outside(`/usr/bin/bash -c "npm test"`)).toBe(false)
  expect(outside(`/bin/zsh -lc 'cat /etc/hosts'`)).toBe(true)
  expect(outside(`/bin/zsh -lc '/bin/zsh -lc ls'`)).toBe(true)
  expect(outside(`cat /bin/zsh -lc x`)).toBe(true)
  expect(outside(`/bin/zsh ../run.sh`)).toBe(true)
  expect(outside(`/tmp/bin/zsh -lc ls`)).toBe(true)
})

test('pending requests keep FIFO within kind and show truthful origin/path warnings', () => {
  const entries = [
    request('plan', { requestKind: 'plan' }),
    request('q', { requestKind: 'question' }),
    request('first'),
    request('second'),
    request('settled', { status: 'approved' }),
  ]
  expect(orderedPendingRequests(entries).map((entry) => entry.requestId)).toEqual(['first', 'second', 'q', 'plan'])
  expect(
    approvalOutsideWorkspace(
      request('read', { action: 'Read', input: { file_path: '../private.txt' } }),
      '/Users/dev/project',
    ),
  ).toBe(true)
  expect(
    approvalOutsideWorkspace(
      request('read', { action: 'Read', input: { file_path: 'src/app.ts' } }),
      '/Users/dev/project',
    ),
  ).toBe(false)
  expect(
    approvalOutsideWorkspace(request('shell', { input: { command: 'cat /etc/hosts' } }), '/Users/dev/project'),
  ).toBe(true)
  expect(approvalOutsideWorkspace(request('cwd', { cwd: '/Users/dev/other' }), '/Users/dev/project')).toBe(true)
  const html = renderToStaticMarkup(
    <ConversationPermissionCard
      entry={request('r', { originAgentId: 'worker', input: { command: 'cat /etc/hosts' } })}
      workspaceRoot="/Users/dev/project"
      onApprove={() => undefined}
      busy={false}
    />,
  )
  expect(html).toContain('Requested by subagent')
  expect(html).toContain('This uses a file or folder outside this chat’s folder.')
  const blocked = renderToStaticMarkup(
    <ConversationPermissionCard
      entry={request('r', { suppressAlwaysAllowRule: true })}
      workspaceRoot="/Users/dev/project"
      onApprove={() => undefined}
      busy={false}
    />,
  )
  expect(blocked).not.toContain('Remember permission')
  expect(blocked).toContain('Allow once')
})

// The window's own Studio, welcomed with the owner's grant.
const ownerTransport = studioConversationTransport(() => chatWelcome())

test('a remembered rule is scoped to the workspace, else to the folder the request runs in, whichever server runs the chat', () => {
  const card = (entry: Approval, workspaceRoot?: string) =>
    renderToStaticMarkup(
      <ConversationTransportProvider value={ownerTransport}>
        <ConversationPermissionCard
          entry={entry}
          {...(workspaceRoot ? { workspaceRoot } : {})}
          onApprove={() => undefined}
          busy={false}
        />
      </ConversationTransportProvider>,
    )
  expect(card(request('root'), '/Users/dev/project')).toContain('Remember permission')
  // No workspace folder (a paired machine's chat, or one here without one): the request's folder names it.
  expect(card(request('cwd', { cwd: '/Users/dev/project' }))).toContain('Remember permission')
  // Neither: no folder to scope a rule to, so none is offered.
  expect(card(request('none'))).not.toContain('Remember permission')
})

test('queue navigation preserves question answers, resolves selected ids, and defaults unsafe Enter to Deny', async () => {
  const dom = new JSDOM('<!doctype html><body><div id="root"></div></body>', {
    url: 'http://localhost',
    pretendToBeVisual: true,
  })
  const previous = Object.getOwnPropertyDescriptors(globalThis)
  Object.assign(globalThis, {
    window: dom.window,
    document: dom.window.document,
    navigator: dom.window.navigator,
    HTMLElement: dom.window.HTMLElement,
    Element: dom.window.Element,
    Node: dom.window.Node,
    requestAnimationFrame: dom.window.requestAnimationFrame.bind(dom.window),
    cancelAnimationFrame: dom.window.cancelAnimationFrame.bind(dom.window),
    IS_REACT_ACT_ENVIRONMENT: true,
  })
  const { act } = await import('react')
  const { createRoot } = await import('react-dom/client')
  const root = createRoot(document.getElementById('root')!)
  const onApprove = vi.fn()
  const entries = [
    request('first'),
    request('second', { defaultToNo: true }),
    request('question', {
      requestKind: 'question',
      questions: [
        {
          question: 'Choose a mode',
          header: 'Mode',
          options: [
            { label: 'Fast', description: '' },
            { label: 'Careful', description: '' },
          ],
          multiSelect: false,
        },
      ],
    }),
  ]
  const button = (label: string) =>
    [...document.querySelectorAll<HTMLButtonElement>('button')].find(
      (element) =>
        (element.getAttribute('aria-label') === label || element.textContent?.trim() === label) &&
        !element.closest('[hidden]'),
    )!
  const activeCard = () =>
    [...document.querySelectorAll<HTMLElement>('[role="group"]')].find((element) => !element.closest('[hidden]'))!
  const press = (element: Element, key: string, altKey = false) =>
    element.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key, altKey, bubbles: true, cancelable: true }))
  try {
    await act(async () =>
      root.render(
        <ConversationTransportProvider value={ownerTransport}>
          <ConversationPendingDock
            pendingApprovals={entries}
            workspaceRoot="/Users/dev/project"
            onApprove={onApprove}
            busy={false}
          />
        </ConversationTransportProvider>,
      ),
    )
    expect(document.querySelector('[role="status"]')?.textContent).toBe('1/3')
    await act(async () => press(activeCard(), 'ArrowRight', true))
    expect(document.querySelector('[role="status"]')?.textContent).toBe('2/3')
    expect(document.activeElement).toBe(button('Deny'))
    await act(async () => press(activeCard(), 'Enter'))
    expect(onApprove).toHaveBeenLastCalledWith('second', false, undefined, 'deny')
    onApprove.mockClear()
    await act(async () => {
      press(button('Deny'), 'Enter')
      button('Deny').click()
    })
    expect(onApprove).toHaveBeenCalledExactlyOnceWith('second', false, undefined, 'deny')
    await act(async () => button('Next request').click())
    await act(async () => press(activeCard(), '1'))
    const selected = () => document.querySelector('[aria-label="Mode"] [aria-checked="true"]')
    // Selection survives leaving and returning to the question's mounted card.
    await act(async () => button('Previous request').click())
    await act(async () => button('Next request').click())
    expect(selected()?.textContent).toContain('Fast')
    // "Something else" is the row after the options; picking it opens its field.
    await act(async () => press(activeCard(), '3'))
    const answerInput = document.querySelector<HTMLInputElement>('[aria-label="Other answer for: Choose a mode"]')!
    expect(document.activeElement).toBe(answerInput)
    // Option and an arrow move the caret by a word there, not to another request.
    let wordMove = false
    await act(async () => {
      wordMove = press(answerInput, 'ArrowLeft', true)
    })
    expect(wordMove).toBe(true)
    expect(document.querySelector('[role="status"]')?.textContent).toBe('3/3')
    await act(async () =>
      answerInput.dispatchEvent(
        new dom.window.KeyboardEvent('keydown', {
          key: 'Enter',
          isComposing: true,
          bubbles: true,
          cancelable: true,
        }),
      ),
    )
    expect(onApprove).toHaveBeenCalledTimes(1)
    await act(async () => press(activeCard(), '1'))
    expect(document.querySelector('[aria-label="Other answer for: Choose a mode"]')).toBeNull()
    await act(async () => press(activeCard(), 'Enter'))
    expect(onApprove).toHaveBeenLastCalledWith('question', true, { 'Choose a mode': 'Fast' })
    await act(async () =>
      root.render(
        <ConversationTransportProvider value={ownerTransport}>
          <ConversationPendingDock
            pendingApprovals={[entries[0]]}
            workspaceRoot="/Users/dev/project"
            onApprove={onApprove}
            busy={false}
          />
        </ConversationTransportProvider>,
      ),
    )
    await act(async () => button('Allow once').click())
    expect(onApprove).toHaveBeenLastCalledWith('first', true, undefined, 'once')
    await act(async () => button('Remember permission').click())
    // Each remember choice names the exact grant, not a generic "allow".
    expect(document.body.textContent).toContain('Allow "git status …" for this conversation')
    await act(async () => button('Always allow "git status …" in this workspace').click())
    expect(onApprove).toHaveBeenLastCalledWith('first', true, undefined, 'always')
  } finally {
    await act(async () => root.unmount())
    dom.window.close()
    for (const key of [
      'window',
      'document',
      'navigator',
      'HTMLElement',
      'Element',
      'Node',
      'requestAnimationFrame',
      'cancelAnimationFrame',
      'IS_REACT_ACT_ENVIRONMENT',
    ]) {
      if (previous[key]) Object.defineProperty(globalThis, key, previous[key])
      else Reflect.deleteProperty(globalThis, key)
    }
  }
})

// Mounts `ui` in a fresh DOM after `prepare` has set the page up (a focused
// composer, say), and hands the document to `check`.
async function mountDock(
  prepare: (document: Document) => void,
  ui: React.ReactElement,
  check: (document: Document, act: (run: () => void) => Promise<void>) => void | Promise<void>,
) {
  const dom = new JSDOM(
    '<!doctype html><body><textarea aria-label="Composer"></textarea><div id="root"></div></body>',
    {
      url: 'http://localhost',
      pretendToBeVisual: true,
    },
  )
  const keys = [
    'window',
    'document',
    'navigator',
    'HTMLElement',
    'Element',
    'Node',
    'requestAnimationFrame',
    'cancelAnimationFrame',
    'IS_REACT_ACT_ENVIRONMENT',
  ]
  const previous = Object.getOwnPropertyDescriptors(globalThis)
  Object.assign(globalThis, {
    window: dom.window,
    document: dom.window.document,
    navigator: dom.window.navigator,
    HTMLElement: dom.window.HTMLElement,
    Element: dom.window.Element,
    Node: dom.window.Node,
    requestAnimationFrame: dom.window.requestAnimationFrame.bind(dom.window),
    cancelAnimationFrame: dom.window.cancelAnimationFrame.bind(dom.window),
    IS_REACT_ACT_ENVIRONMENT: true,
  })
  const { act } = await import('react')
  const { createRoot } = await import('react-dom/client')
  const root = createRoot(dom.window.document.getElementById('root')!)
  try {
    prepare(dom.window.document)
    await act(async () => root.render(ui))
    await check(dom.window.document, (run) => act(async () => run()))
  } finally {
    await act(async () => root.unmount())
    dom.window.close()
    for (const key of keys) {
      if (previous[key]) Object.defineProperty(globalThis, key, previous[key])
      else Reflect.deleteProperty(globalThis, key)
    }
  }
}

test('a request that arrives while the composer has focus leaves focus there and announces itself', async () => {
  const onApprove = vi.fn()
  let composer: HTMLTextAreaElement
  await mountDock(
    (document) => {
      composer = document.querySelector('textarea')!
      composer.focus()
    },
    <ConversationPermissionCard entry={request('typing')} onApprove={onApprove} busy={false} />,
    async (document, act) => {
      expect(document.activeElement).toBe(composer)
      expect(
        [...document.querySelectorAll('[role="status"]')].some((status) =>
          status.textContent?.includes('Permission request'),
        ),
      ).toBe(true)
      // An Enter meant for the message goes to the message, not the card.
      await act(() =>
        composer.dispatchEvent(
          new document.defaultView!.KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }),
        ),
      )
      expect(onApprove).not.toHaveBeenCalled()
      // Once the card has focus, its own shortcuts work.
      const card = document.querySelector<HTMLElement>('[role="group"]')!
      await act(() => card.focus())
      await act(() =>
        card.dispatchEvent(
          new document.defaultView!.KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }),
        ),
      )
      expect(onApprove).toHaveBeenCalledWith('typing', true, undefined, 'once')
    },
  )
})

test('a request that arrives with nothing focused takes focus so its shortcuts work at once', async () => {
  await mountDock(
    () => undefined,
    <ConversationPlanCard
      entry={request('plan', { requestKind: 'plan', plan: 'Do it' })}
      onApprove={vi.fn()}
      busy={false}
    />,
    (document) => {
      expect(document.activeElement?.getAttribute('aria-label')).toBe('Plan approval')
      expect([...document.querySelectorAll('[role="status"]')].every((status) => !status.textContent)).toBe(true)
    },
  )
})

test('a request that arrives while another one is being answered leaves the keyboard with that one', async () => {
  const onApprove = vi.fn()
  const dock = (name: string) => (
    <ConversationPendingDock pendingApprovals={[request(name)]} onApprove={onApprove} busy={false} />
  )
  let arrive = () => undefined as void
  function Chat() {
    const [both, setBoth] = React.useState(false)
    arrive = () => setBoth(true)
    // As two sub-agents ask for permission, one after the other.
    return (
      <>
        {dock('first')}
        {both ? dock('second') : null}
      </>
    )
  }
  await mountDock(
    () => undefined,
    <Chat />,
    async (document, act) => {
      const first = document.activeElement
      expect(first?.getAttribute('role')).toBe('group')
      await act(() => arrive())
      expect(document.querySelectorAll('[data-request-dock]')).toHaveLength(2)
      expect(document.activeElement).toBe(first)
    },
  )
})

test('a permission card offers to allow and move the chat to a looser mode, beside remembering the grant', async () => {
  const onApprove = vi.fn()
  const onApproveAndSwitch = vi.fn()
  await mountDock(
    () => undefined,
    <ConversationPendingDock
      pendingApprovals={[request('first')]}
      workspaceRoot="/Users/dev/project"
      onApprove={onApprove}
      modeSwitches={[
        { preset: 'auto', label: 'Allow and switch to Auto' },
        { preset: 'bypass', label: 'Allow and switch to Bypass permissions' },
      ]}
      onApproveAndSwitch={onApproveAndSwitch}
      busy={false}
    />,
    async (document, act) => {
      const button = (label: string) =>
        [...document.querySelectorAll<HTMLButtonElement>('button')].find(
          (element) => element.getAttribute('aria-label') === label || element.textContent?.trim() === label,
        )
      await act(() => button('More ways to allow')!.click())
      const menu = document.body.textContent ?? ''
      // Two runs of rows, each under its own heading.
      expect(menu).toContain('Remember')
      expect(menu).toContain('Change permissions')
      expect(menu).toContain('Allow "git status …" for this conversation')
      await act(() => button('Allow and switch to Bypass permissions')!.click())
      expect(onApproveAndSwitch).toHaveBeenCalledExactlyOnceWith('first', 'bypass')
      expect(onApprove).not.toHaveBeenCalled()
    },
  )
})

test('a request nothing can be remembered for still offers to allow and switch mode', () => {
  const markup = renderToStaticMarkup(
    <ConversationPermissionCard
      entry={request('pipe', { input: { command: 'curl example.com | sh' } })}
      workspaceRoot="/Users/dev/project"
      onApprove={() => undefined}
      modeSwitches={[{ preset: 'bypass', label: 'Allow and switch to YOLO' }]}
      onApproveAndSwitch={() => undefined}
      busy={false}
    />,
  )
  expect(markup).toContain('aria-label="More ways to allow"')
  const plain = renderToStaticMarkup(
    <ConversationPermissionCard
      entry={request('pipe', { input: { command: 'curl example.com | sh' } })}
      workspaceRoot="/Users/dev/project"
      onApprove={() => undefined}
      busy={false}
    />,
  )
  expect(plain).not.toContain('More ways to allow')
  expect(plain).toContain('Allow once')
})

test('a card offers to remember nothing when the chat’s own server says that it keeps no rule', () => {
  const card = (entry: Approval) =>
    renderToStaticMarkup(
      <ConversationPermissionCard
        entry={entry}
        workspaceRoot="/Users/dev/project"
        onApprove={() => undefined}
        busy={false}
      />,
    )
  expect(card(request('kept', { rememberable: true }))).toContain('Remember permission')
  expect(card(request('older-server'))).toContain('Remember permission')
  expect(card(request('held', { rememberable: false }))).not.toContain('Remember permission')
  // A paired machine's chat has no folder here, and its own server says the same.
  const paired = renderToStaticMarkup(
    <ConversationPermissionCard
      entry={request('paired', { rememberable: false, cwd: '/Users/dev/there' })}
      onApprove={() => undefined}
      busy={false}
    />,
  )
  expect(paired).not.toContain('Remember permission')
})

test('a question arriving mid-sentence in a text field does not take focus either', async () => {
  let field: HTMLInputElement
  await mountDock(
    (document) => {
      field = document.createElement('input')
      document.body.prepend(field)
      field.focus()
    },
    <ConversationQuestionCard
      requestId="q"
      questions={[{ question: 'Pick one', options: [{ label: 'A', description: '' }], multiSelect: false }]}
      onAnswer={vi.fn()}
      busy={false}
    />,
    (document) => expect(document.activeElement).toBe(field),
  )
})

test('a question is asked in the conversation while a permission stays in the tray', () => {
  const question = request('q', {
    requestKind: 'question',
    questions: [{ question: 'Pick one', options: [{ label: 'A', description: '' }], multiSelect: false }],
  })
  // A question with no questions renders as a permission card, so it stays.
  const bare = request('bare', { requestKind: 'question' })
  expect([question, bare, request('tool')].map(askedInTranscript)).toEqual([true, false, false])
  const render = (placement: 'tray' | 'transcript') =>
    renderToStaticMarkup(
      <ConversationPendingDock
        placement={placement}
        pendingApprovals={[request('tool'), question]}
        onApprove={() => undefined}
        busy={false}
      />,
    )
  const tray = render('tray')
  expect(tray).toContain('Permission request')
  expect(tray).not.toContain('Question from the agent')
  // One request per dock, so neither counts the other's.
  expect(tray).not.toContain('1/2')
  const transcript = render('transcript')
  expect(transcript).toContain('Question from the agent')
  expect(transcript).not.toContain('Permission request')
})

test('a question out of sight takes no keys, and one in sight does', async () => {
  const card = (inSight: boolean) => (
    <ConversationQuestionCard
      requestId="q"
      questions={[{ question: 'Pick one', options: [{ label: 'A', description: '' }], multiSelect: false }]}
      onAnswer={vi.fn()}
      busy={false}
      inTranscript
      inSight={() => inSight}
    />
  )
  const focused = (document: Document) => document.activeElement?.getAttribute('aria-label')
  const nothing = () => undefined
  await mountDock(nothing, card(false), (document) => expect(focused(document)).not.toBe('Question from the agent'))
  await mountDock(nothing, card(true), (document) => expect(focused(document)).toBe('Question from the agent'))
})

test('a multi-line command keeps its lines in the permission card and can be copied', () => {
  const html = renderToStaticMarkup(
    <ConversationPermissionCard
      entry={request('multi', { input: { command: 'npm test \\\n  --reporter=dot\ncd app && npm run build' } })}
      onApprove={() => undefined}
      busy={false}
    />,
  )
  const document = new JSDOM(html).window.document
  const pre = document.querySelector('pre')
  expect(pre?.textContent).toBe('npm test \\\n  --reporter=dot\ncd app && npm run build')
  expect(pre?.className).toContain('whitespace-pre-wrap')
  expect(document.querySelector('[aria-label="Copy command"]')).not.toBeNull()
})

test('a question renders its markdown, and its options their inline marks', () => {
  const html = renderToStaticMarkup(
    <ConversationQuestionCard
      requestId="q"
      questions={[
        {
          question: 'Which **scale** should replies use?',
          header: 'Scale',
          options: [{ label: '**Compact** (Recommended)', description: 'Body stays at `13px`.' }],
          multiSelect: false,
        },
      ]}
      onAnswer={() => undefined}
      busy={false}
    />,
  )
  const document = new JSDOM(html).window.document
  expect(html).not.toContain('**')
  expect([...document.querySelectorAll('strong')].map((node) => node.textContent)).toEqual(['scale', 'Compact'])
  expect(document.querySelector('[role="radio"] code')?.textContent).toBe('13px')
})

test('a question that takes no free text offers no Something else', () => {
  const html = renderToStaticMarkup(
    <ConversationQuestionCard
      requestId="q"
      questions={[
        { question: 'Which scale?', options: [{ label: 'Compact' }], multiSelect: false, allowFreeText: false },
      ]}
      onAnswer={() => undefined}
      busy={false}
    />,
  )
  expect(html).not.toContain('Something else')
})

test('a choose-one question’s rows wear the kit’s radio mark, a choose-many one’s its checkbox', () => {
  const card = (multiSelect: boolean) =>
    new JSDOM(
      renderToStaticMarkup(
        <ConversationQuestionCard
          requestId="q"
          questions={[
            {
              question: 'Which scale?',
              header: 'Scale',
              options: [{ label: 'Compact' }, { label: 'Comfortable' }],
              multiSelect,
            },
          ]}
          onAnswer={() => undefined}
          busy={false}
        />,
      ),
    ).window.document
  const one = card(false)
  const rows = [...one.querySelectorAll('[role="radio"]')]
  expect(rows.length).toBeGreaterThan(0)
  for (const row of rows) {
    const mark = row.querySelector('[data-radio-mark]')
    expect(mark?.getAttribute('aria-hidden')).toBe('true')
    // Round by the system's pill radius, not a hand-rolled `rounded-full`.
    expect(mark?.className).toContain('rounded-[var(--sem-radius-pill)]')
  }
  expect(one.querySelector('.rounded-full')).toBeNull()
  const many = card(true)
  expect(many.querySelector('[data-radio-mark]')).toBeNull()
  expect(many.querySelector('[role="menuitemcheckbox"] [aria-hidden="true"]')).not.toBeNull()
})

test('a plan can be copied, and a long one offers to show in full', () => {
  const short = renderToStaticMarkup(
    <ConversationPlanCard
      entry={request('p', { requestKind: 'plan', plan: '1. One\n2. Two' })}
      onApprove={() => undefined}
      busy={false}
    />,
  )
  expect(short).toContain('aria-label="Copy plan"')
  expect(short).not.toContain('Show full plan')
  const long = renderToStaticMarkup(
    <ConversationPlanCard
      entry={request('p', {
        requestKind: 'plan',
        plan: Array.from({ length: 30 }, (_, index) => `${index + 1}. Step`).join('\n'),
      })}
      onApprove={() => undefined}
      busy={false}
    />,
  )
  expect(long).toContain('Show full plan')
})

test('a plan waiting for a decision can be opened in the pane from the dock', () => {
  const entry = request('p', { requestKind: 'plan', plan: '# Move the cache\n\n1. One' })
  const outside = renderToStaticMarkup(<ConversationPlanCard entry={entry} onApprove={() => undefined} busy={false} />)
  expect(outside).not.toContain('Open plan')
  const inside = renderToStaticMarkup(
    <ConversationLinkProvider viewKey="view" workspaceId="ws" agentId="agent" cwd="/repo" workspaceRoot="/repo">
      <ConversationPlanCard entry={entry} onApprove={() => undefined} busy={false} />
    </ConversationLinkProvider>,
  )
  expect(inside).toContain('Open plan')
  expect(inside.indexOf('Open plan')).toBeLessThan(inside.indexOf('Approve plan'))
})

test('a settled request draws its command as code, the command itself unchanged', () => {
  // The agent's own backticks around the command go; the ones in it stay.
  const command = 'echo `whoami` > __x__'
  const titled = request('titled', { action: `Run \`${command}\``, summary: `Run \`${command}\``, input: { command } })
  expect(settledRequestParts(titled)).toEqual({ before: 'Run', command, after: '' })
  const drawn = JSDOM.fragment(renderToStaticMarkup(<ResolvedDecisionRow entry={{ ...titled, status: 'denied' }} />))
  expect(drawn.querySelector('code')?.textContent).toBe(command)
  expect(drawn.textContent).toContain(`Run ${command}`)
  // The letters of a short command inside another word are not the command.
  const short = request('short', { action: 'Use tools', summary: 'Use tools', input: { command: 'ls' } })
  expect(settledRequestParts(short)).toEqual({ before: 'Use tools', command: 'ls', after: '' })
  expect(settledRequestParts(request('read', { action: 'Read', input: { file_path: '/a' } }))).toBeNull()
})
