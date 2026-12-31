import assert from 'node:assert/strict'

import { JSDOM } from 'jsdom'
import React, { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeAll, test } from 'vitest'

import {
  BROWSER_PICKED_CHANNEL,
  BROWSER_QUOTE_KEY_CHANNEL,
  BROWSER_SELECTION_CHANNEL,
  BROWSER_SELECTION_MOVED_CHANNEL,
  type BrowserTabState,
} from '../../../../../../shared/browser'
import type { WorkspacePaneTab } from '../../../../../../shared/workspace'
import type { SelectionAnchor, SelectionCitation, WrittenComment } from '../../../panels/agentChat/quoteSelection'

// The element picker and words selected on a page, in a browser tab beside a
// chat: a pick becomes a quote in that chat's composer instead of a copy, the
// picker's right-click menu still copies, and a selection gets the chat's own
// comment box.

let dom: JSDOM
const clipboard: string[] = []

beforeAll(() => {
  dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'http://localhost', pretendToBeVisual: true })
  const anyGlobal = globalThis as unknown as Record<string, unknown>
  anyGlobal.window = dom.window
  anyGlobal.document = dom.window.document
  anyGlobal.navigator = dom.window.navigator
  anyGlobal.HTMLElement = dom.window.HTMLElement
  anyGlobal.Element = dom.window.Element
  anyGlobal.Node = dom.window.Node
  anyGlobal.getComputedStyle = dom.window.getComputedStyle.bind(dom.window)
  anyGlobal.requestAnimationFrame = dom.window.requestAnimationFrame.bind(dom.window)
  anyGlobal.cancelAnimationFrame = dom.window.cancelAnimationFrame.bind(dom.window)
  anyGlobal.IS_REACT_ACT_ENVIRONMENT = true
  ;(dom.window as unknown as Record<string, unknown>).api = new Proxy(
    {
      platform: 'darwin',
      getWindowZoomFactor: () => 1,
      onBrowserState: (hear: typeof browserState) => {
        browserState = hear
        return () => undefined
      },
      browserConfig: async () => ({ partition: 'persist:test', preloadUrl: 'file:///guest.js' }),
      clipboardWriteText: async (text: string) => {
        clipboard.push(text)
      },
    } as Record<string, unknown>,
    {
      get: (target, key: string) =>
        key in target ? target[key] : key.startsWith('on') ? () => () => {} : () => Promise.resolve(undefined),
    },
  )
})

const cleanups: (() => void)[] = []
/** What main says of the tab. */
let browserState: (state: Partial<BrowserTabState> & { tabId: string }) => void = () => undefined
/** The chat refuses a quote: it is too long, or there is no room for it. */
let chatIsFull = false

afterEach(() => {
  chatIsFull = false
  for (const cleanup of cleanups.splice(0)) cleanup()
  clipboard.length = 0
})

const PICKED = {
  url: 'http://localhost:5173/cart',
  title: 'Cart',
  selector: '#buy',
  tagName: 'button',
  text: 'Buy now',
  outerHtml: '<button id="buy">Buy now</button>',
  rect: { x: 10, y: 20, width: 100, height: 30 },
  viewport: { width: 400, height: 800 },
  styles: {},
  attributes: { id: 'buy' },
  components: ['BuyButton'],
  source: null,
}

async function mountTab(paneHost: 'pane' | 'pop-out' = 'pane'): Promise<{
  root: Root
  host: HTMLElement
  cited: { citation: SelectionCitation; anchor: SelectionAnchor | null; written?: WrittenComment }[]
}> {
  const { useWorkspaceStore } = await import('../../../../store/workspaceStore')
  const { registerMountedChatView } = await import('../../../panels/agentChat/mountedChatViews')
  const { BrowserTab } = await import('./BrowserTab')
  useWorkspaceStore.setState({
    workspaces: [{ id: 'ws', agents: { agent: { conversation: { providerId: 'claude', modelId: 'x' } } } }] as never,
  })
  const cited: { citation: SelectionCitation; anchor: SelectionAnchor | null; written?: WrittenComment }[] = []
  cleanups.push(
    registerMountedChatView({
      workspaceId: 'ws',
      agentId: 'agent',
      isFocused: () => false,
      toggleModelPicker: () => undefined,
      insertPageQuote: (citation, anchor, written) => {
        if (chatIsFull) return false
        cited.push({ citation, anchor, written })
        return true
      },
    }),
  )
  const host = dom.window.document.createElement('div')
  dom.window.document.body.appendChild(host)
  const root = createRoot(host)
  const tab = { id: 'tab-1', kind: 'browser', url: 'http://localhost:5173/cart' } as WorkspacePaneTab
  const { PaneHostContext } = await import('../paneHost')
  await act(async () => {
    root.render(
      React.createElement(
        PaneHostContext.Provider,
        { value: paneHost },
        React.createElement(BrowserTab, { workspaceId: 'ws', tab, active: true }),
      ),
    )
  })
  await act(async () => new Promise((resolve) => setTimeout(resolve, 0)))
  const webview = host.querySelector('webview') as unknown as HTMLElement & { send: (...args: unknown[]) => void }
  webview.send = () => undefined
  webview.getBoundingClientRect = () =>
    ({ left: 100, top: 50, width: 200, height: 400, right: 300, bottom: 450 }) as DOMRect
  cleanups.push(() => {
    act(() => root.unmount())
    host.remove()
  })
  return { root, host, cited }
}

async function fromGuest(host: HTMLElement, channel: string, payload: unknown): Promise<void> {
  const event = new dom.window.Event('ipc-message') as Event & { channel: string; args: unknown[] }
  event.channel = channel
  event.args = [payload]
  await act(async () => {
    host.querySelector('webview')!.dispatchEvent(event)
    await new Promise((resolve) => setTimeout(resolve, 0))
  })
}

test('a pick becomes a quote in the chat beside the pane, under the element on screen, and nothing is copied', async () => {
  const { host, cited } = await mountTab()
  await act(async () => host.querySelector<HTMLButtonElement>('[aria-label="Pick an element to quote"]')!.click())
  await fromGuest(host, BROWSER_PICKED_CHANNEL, PICKED)
  assert.equal(cited.length, 1)
  assert.equal(cited[0]!.citation.quote, 'Buy now')
  assert.equal(cited[0]!.citation.page?.element?.selector, '#buy')
  assert.equal(cited[0]!.citation.page?.element?.component, 'BuyButton')
  // The page is drawn at half its size: the element's box, halved, from the guest's corner.
  assert.deepEqual(cited[0]!.anchor, { left: 105, top: 60, right: 155, bottom: 75 })
  assert.deepEqual(clipboard, [])
})

test("the picker's right-click menu still copies the element, and quotes nothing", async () => {
  const { host, cited } = await mountTab()
  const picker = host.querySelector<HTMLButtonElement>('[aria-label="Pick an element to quote"]')!
  await act(async () => {
    picker.dispatchEvent(
      new dom.window.MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 5, clientY: 5 }),
    )
  })
  const copyItem = Array.from(dom.window.document.querySelectorAll('[role="menuitem"]')).find(
    (item) => item.textContent === 'Pick an element to copy',
  ) as HTMLElement
  assert.ok(copyItem)
  await act(async () => copyItem.click())
  await fromGuest(host, BROWSER_PICKED_CHANNEL, PICKED)
  assert.equal(cited.length, 0)
  assert.equal(clipboard.length, 1)
  assert.ok(clipboard[0]!.startsWith('<browser_element url="http://localhost:5173/cart" selector="#buy"'))
  // The next pick quotes again.
  await act(async () => picker.click())
  await fromGuest(host, BROWSER_PICKED_CHANNEL, PICKED)
  assert.equal(cited.length, 1)
})

test("words selected on the page get the chat's comment box, which quotes them with their page", async () => {
  const { host, cited } = await mountTab()
  await fromGuest(host, BROWSER_SELECTION_CHANNEL, {
    url: 'http://localhost:5173/pricing',
    title: 'Pricing',
    text: 'Start your free trial',
    rect: { left: 40, top: 100, right: 120, bottom: 140 },
    viewport: { width: 400, height: 800 },
  })
  const toolbar = dom.window.document.querySelector('[data-quote-box]')
  assert.ok(toolbar, 'the box opens under the words')
  await act(async () => (toolbar!.querySelector('button') as HTMLButtonElement).click())
  await act(async () => new Promise((resolve) => setTimeout(resolve, 0)))
  assert.equal(cited.length, 1)
  assert.equal(cited[0]!.citation.quote, 'Start your free trial')
  assert.deepEqual(cited[0]!.citation.page, { url: 'http://localhost:5173/pricing', title: 'Pricing' })
  assert.deepEqual(cited[0]!.anchor, { left: 120, top: 100, right: 160, bottom: 120 })
  assert.equal(dom.window.document.querySelector('[data-quote-box]'), null)
  // A selection that is gone takes the box with it.
  await fromGuest(host, BROWSER_SELECTION_CHANNEL, {
    url: 'http://localhost:5173/pricing',
    title: 'Pricing',
    text: 'Again',
    rect: { left: 0, top: 0, right: 1, bottom: 1 },
    viewport: { width: 400, height: 800 },
  })
  assert.ok(dom.window.document.querySelector('[data-quote-box]'))
  await fromGuest(host, BROWSER_SELECTION_CHANNEL, null)
  assert.equal(dom.window.document.querySelector('[data-quote-box]'), null)
})

test('a browser tab in a window of its own says when the hand-off failed, rather than that there is no chat', async () => {
  const { useToastStore } = await import('../../../../store/toastStore')
  const api = (dom.window as unknown as { api: Record<string, unknown> }).api
  const sent: string[] = []
  for (const [answer, says] of [
    [{ accepted: false, refused: true }, 'Couldn’t add the quote to the chat. You can paste it in instead.'],
    [null, 'Couldn’t add the quote to the chat. You can paste it in instead.'],
    [{ accepted: false }, 'There’s no chat here to add the quote to.'],
  ] as const) {
    api.sendDiffToChat = async (input: { text: string }) => {
      sent.push(input.text)
      if (answer === null) throw new Error('gone')
      return answer
    }
    useToastStore.setState({ toasts: [] })
    const { host } = await mountTab('pop-out')
    await fromGuest(host, BROWSER_SELECTION_CHANNEL, {
      url: 'http://localhost:5173/pricing',
      title: 'Pricing',
      text: 'Start your free trial',
      rect: { left: 40, top: 100, right: 120, bottom: 140 },
      viewport: { width: 400, height: 800 },
    })
    const toolbar = dom.window.document.querySelector('[data-quote-box]')!
    await act(async () => (toolbar.querySelector('button') as HTMLButtonElement).click())
    await act(async () => new Promise((resolve) => setTimeout(resolve, 0)))
    assert.ok(clipboard.at(-1)!.startsWith('> From a web page:'))
    assert.equal(useToastStore.getState().toasts.at(-1)?.description, says)
    for (const cleanup of cleanups.splice(0)) cleanup()
  }
  assert.ok(sent.every((text) => text.startsWith('[Quote 1](builddog-quote:')))
  delete api.sendDiffToChat
})

test('a scroll moves the box with the words, which keep what they were when they settled', async () => {
  const { host, cited } = await mountTab()
  await fromGuest(host, BROWSER_SELECTION_CHANNEL, {
    url: 'http://localhost:5173/pricing',
    title: 'Pricing',
    text: 'Start your free trial',
    rect: { left: 40, top: 100, right: 120, bottom: 140 },
    viewport: { width: 400, height: 800 },
  })
  await fromGuest(host, BROWSER_SELECTION_MOVED_CHANNEL, { rect: { left: 'x' }, viewport: {} })
  await fromGuest(host, BROWSER_SELECTION_MOVED_CHANNEL, {
    rect: { left: 40, top: 200, right: 120, bottom: 240 },
    viewport: { width: 400, height: 800 },
  })
  const toolbar = dom.window.document.querySelector('[data-quote-box]')!
  await act(async () => (toolbar.querySelector('button') as HTMLButtonElement).click())
  await act(async () => new Promise((resolve) => setTimeout(resolve, 0)))
  assert.equal(cited[0]!.citation.quote, 'Start your free trial')
  assert.deepEqual(cited[0]!.anchor, { left: 120, top: 150, right: 160, bottom: 170 })
})

test('the box goes when the page loses the keyboard, and comes back with the next word from the page', async () => {
  const { host } = await mountTab()
  const selection = {
    url: 'http://localhost:5173/pricing',
    title: 'Pricing',
    text: 'Start your free trial',
    rect: { left: 40, top: 100, right: 120, bottom: 140 },
    viewport: { width: 400, height: 800 },
  }
  await fromGuest(host, BROWSER_SELECTION_CHANNEL, selection)
  assert.ok(dom.window.document.querySelector('[data-quote-box]'))
  await act(async () => {
    host.querySelector('webview')!.dispatchEvent(new dom.window.FocusEvent('blur'))
  })
  assert.equal(dom.window.document.querySelector('[data-quote-box]'), null)
  await fromGuest(host, BROWSER_SELECTION_MOVED_CHANNEL, { rect: selection.rect, viewport: selection.viewport })
  assert.ok(dom.window.document.querySelector('[data-quote-box]'))
})

test('what is typed on the page goes into the box, and the comment into the chat with the words', async () => {
  const { host, cited } = await mountTab()
  await fromGuest(host, BROWSER_SELECTION_CHANNEL, {
    url: 'http://localhost:5173/pricing',
    title: 'Pricing',
    text: 'Start your free trial',
    rect: { left: 40, top: 100, right: 120, bottom: 140 },
    viewport: { width: 400, height: 800 },
  })
  const field = () => dom.window.document.querySelector<HTMLTextAreaElement>('[data-quote-box] textarea')
  assert.notEqual(dom.window.document.activeElement, field(), 'the page keeps the keyboard, for copying')
  await fromGuest(host, BROWSER_QUOTE_KEY_CHANNEL, { text: 'W' })
  assert.equal(dom.window.document.activeElement, field())
  await fromGuest(host, BROWSER_QUOTE_KEY_CHANNEL, { text: 'h' })
  // The page may drop its selection by now, and the box keeps the words.
  await fromGuest(host, BROWSER_SELECTION_CHANNEL, null)
  assert.equal(field()?.value, 'Wh')
  await act(async () => {
    field()!.dispatchEvent(
      new dom.window.KeyboardEvent('keydown', { key: 'Enter', metaKey: true, bubbles: true, cancelable: true }),
    )
  })
  assert.equal(cited[0]!.citation.quote, 'Start your free trial')
  assert.deepEqual(cited[0]!.written, { comment: 'Wh', send: true })
  assert.equal(field(), null)
})

test('a page paints out of view while an agent works in it, for its screenshots, and not after', async () => {
  const { usePaintingTabsStore } = await import('./paintingTabs')
  const painting = () => Object.values(usePaintingTabsStore.getState().needed).map(({ tabId }) => tabId)
  await mountTab()
  const says = (controller: BrowserTabState['controller']) =>
    act(async () => browserState({ tabId: 'tab-1', url: 'http://localhost:5173/cart', title: 'Cart', controller }))
  await says('human')
  assert.deepEqual(painting(), [])
  await says('agent')
  assert.deepEqual(painting(), ['tab-1'])
  await says('none')
  assert.deepEqual(painting(), [])
})

test.each(['pane', 'pop-out'] as const)(
  'a comment that the chat has no room for stays in its box, and goes once there is room (%s)',
  async (paneHost) => {
    const api = (dom.window as unknown as { api: Record<string, unknown> }).api
    const sent: string[] = []
    api.sendDiffToChat = async ({ text }: { text: string }) => {
      if (chatIsFull) return { accepted: false, noRoom: true }
      sent.push(text)
      return { accepted: true }
    }
    chatIsFull = true
    const { host, cited } = await mountTab(paneHost)
    await fromGuest(host, BROWSER_SELECTION_CHANNEL, {
      url: 'http://localhost:5173/pricing',
      title: 'Pricing',
      text: '無料で始めましょう',
      rect: { left: 40, top: 100, right: 120, bottom: 140 },
      viewport: { width: 400, height: 800 },
    })
    await fromGuest(host, BROWSER_QUOTE_KEY_CHANNEL, { text: '小' })
    const field = () => dom.window.document.querySelector<HTMLTextAreaElement>('[data-quote-box] textarea')
    const save = () =>
      act(async () => {
        field()!.dispatchEvent(
          new dom.window.KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }),
        )
        await new Promise((resolve) => setTimeout(resolve, 0))
      })
    await save()
    assert.equal(field()?.value, '小')
    assert.deepEqual(clipboard, [])
    chatIsFull = false
    await save()
    assert.equal(field(), null)
    assert.equal(paneHost === 'pane' ? cited.length : sent.length, 1)
    delete api.sendDiffToChat
  },
)
