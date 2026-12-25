import { JSDOM } from 'jsdom'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'

import { copy } from '../../../../../../shared/copy'

const words = copy.workspace.pane.browser.previewTab
const origin = 'https://preview-1.example.ts.net'

vi.mock('../../../../studio/webTab', () => ({
  listPreviewPorts: async () => ({ ports: [{ port: 5173, command: 'vite' }] }),
  openPreview: async () => ({ ok: true, previewId: 'p1', origin, enterUrl: `${origin}/enter?code=once` }),
  closePreview: async () => undefined,
  onPreviewsChanged: () => () => {},
}))

let dom: JSDOM

beforeEach(() => {
  dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', { url: 'http://localhost' })
  vi.stubGlobal('window', dom.window)
  vi.stubGlobal('document', dom.window.document)
  vi.stubGlobal('navigator', dom.window.navigator)
  vi.stubGlobal('HTMLElement', dom.window.HTMLElement)
  vi.stubGlobal('Element', dom.window.Element)
  vi.stubGlobal('Node', dom.window.Node)
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
})

afterEach(() => vi.unstubAllGlobals())

test('Reload asks for the page again, not for the entry address whose code is spent', async () => {
  const React = await import('react')
  const { createRoot } = await import('react-dom/client')
  const { PreviewTab } = await import('./PreviewTab')
  const host = dom.window.document.getElementById('root')!
  const root = createRoot(host)
  const frame = () => host.querySelector('iframe')?.getAttribute('src')
  const press = (button: Element | null | undefined) =>
    React.act(async () => {
      button!.dispatchEvent(new dom.window.MouseEvent('click', { bubbles: true }))
    })

  await React.act(async () => root.render(<PreviewTab active />))
  await press([...host.querySelectorAll('button')].find((button) => button.textContent?.startsWith(words.preview2)))
  expect(frame()).toBe(`${origin}/enter?code=once`)

  await press(host.querySelector(`[aria-label="${words.reload}"]`))
  expect(frame()).toBe(`${origin}/`)
  await React.act(async () => root.unmount())
})
