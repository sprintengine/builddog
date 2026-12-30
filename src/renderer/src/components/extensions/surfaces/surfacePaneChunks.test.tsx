// @vitest-environment jsdom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { flushSync } from 'react-dom'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'

vi.mock('./SurfacePanelPane', () => ({ SurfacePanelPane: () => <p>the panel</p> }))
vi.mock('./SurfaceDoorPane', () => ({ SurfaceDoorPane: () => <p>the door</p> }))

let host: HTMLDivElement
let root: Root

beforeEach(() => {
  vi.resetModules()
  host = document.body.appendChild(document.createElement('div'))
  root = createRoot(host)
})
afterEach(() => {
  act(() => root.unmount())
  host.remove()
})

test('once the window has fetched the panes, the first panel and door draw in their first frame', async () => {
  const { preloadSurfacePanes, SurfaceDoorPane, SurfacePanelPane } = await import('./surfacePaneChunks')
  preloadSurfacePanes()
  await vi.dynamicImportSettled()
  flushSync(() =>
    root.render(
      <>
        <SurfacePanelPane extensionKey="acme" panelId="board" workspaceId="w1" />
        <SurfaceDoorPane extensionKey="acme" doorId="home" />
      </>,
    ),
  )
  expect(host.textContent).toBe('the panelthe door')
  expect(host.querySelector('[aria-busy]')).toBeNull()
})

test('a panel that is open before then waits on an empty pane, and leaves what is around it alone', async () => {
  const { SurfacePanelPane } = await import('./surfacePaneChunks')
  const draw = (open: boolean) => (
    <>
      <input aria-label="message" />
      {open ? <SurfacePanelPane extensionKey="acme" panelId="board" workspaceId="w1" /> : null}
    </>
  )
  flushSync(() => root.render(draw(false)))
  const box = host.querySelector('input')!
  box.focus()
  flushSync(() => root.render(draw(true)))
  expect(host.querySelector('[aria-busy]')).not.toBeNull()
  expect(document.activeElement).toBe(box)
  await vi.waitFor(() => expect(host.textContent).toBe('the panel'))
  expect(document.activeElement).toBe(box)
})
