import assert from 'node:assert/strict'
import { renderToStaticMarkup } from 'react-dom/server'

import { FolderTypeIcon } from './AppIcons'
import { test } from 'vitest'

test('AppIcons', async () => {
  // Re-sited by the owner on 2026-09-02: the FOLDER header's icon slot
  // carries the project's own logo when its repo has one, and every way out of
  // that lands back on the plain folder glyph. Workspace rows carry no logo — and
  // since that change, no icon at all.
  const LOGO_SRC = 'data:image/svg+xml;base64,PHN2Zy8+'
  const FOLDER_GLYPH_PATH =
    'M2 4.5C2 3.67 2.67 3 3.5 3H6.5L8 4.5H12.5C13.33 4.5 14 5.17 14 6V11.5C14 12.33 13.33 13 12.5 13H3.5C2.67 13 2 12.33 2 11.5V4.5Z'
  const withLogo = renderToStaticMarkup(<FolderTypeIcon className="icon-sm" logoSrc={LOGO_SRC} />)
  assert.ok(withLogo.includes(`src="${LOGO_SRC}"`), 'a detected logo renders in the folder icon slot')
  assert.ok(withLogo.includes('icon-sm'), 'the logo keeps the slot geometry the glyph would have had')
  assert.ok(withLogo.includes('rounded-[var(--radius-xs)]'), 'the logo carries the chip radius')
  assert.ok(withLogo.includes('aria-hidden="true"'), 'the logo is decorative, like the glyph it replaces')
  assert.ok(!withLogo.includes(FOLDER_GLYPH_PATH), 'the folder glyph steps aside for the logo')
  assert.ok(
    renderToStaticMarkup(<FolderTypeIcon className="icon-sm" logoSrc={null} />).includes(FOLDER_GLYPH_PATH),
    'no logo renders exactly the folder glyph',
  )
  assert.ok(
    renderToStaticMarkup(<FolderTypeIcon className="icon-sm" />).includes(FOLDER_GLYPH_PATH),
    'an undetected folder renders exactly the folder glyph',
  )

  // The load-failure fallback is behaviour, not markup: a data URI that will not
  // decode must degrade to the glyph rather than leave a broken-image box. That
  // needs a real DOM to fire the img error event, so this one test stands one up.
  async function main(): Promise<void> {
    const { JSDOM } = await import('jsdom')
    const dom = new JSDOM('<!doctype html><html><body><div id="root"></div></body></html>', {
      url: 'http://localhost',
      pretendToBeVisual: true,
    })
    const anyGlobal = globalThis as unknown as Record<string, unknown>
    anyGlobal.window = dom.window
    anyGlobal.document = dom.window.document
    anyGlobal.navigator = dom.window.navigator
    anyGlobal.HTMLElement = dom.window.HTMLElement
    anyGlobal.Node = dom.window.Node
    anyGlobal.IS_REACT_ACT_ENVIRONMENT = true

    const React = await import('react')
    const { act } = React
    const { createRoot } = await import('react-dom/client')

    const container = dom.window.document.getElementById('root')!
    const root = createRoot(container)
    await act(async () => {
      root.render(<FolderTypeIcon className="icon-sm" logoSrc="data:image/png;base64,not-an-image" />)
    })

    const image = container.querySelector('img')
    assert.ok(image, 'the logo is attempted first')
    await act(async () => {
      image!.dispatchEvent(new dom.window.Event('error'))
    })

    assert.equal(container.querySelector('img'), null, 'a logo that fails to load leaves no broken-image box')
    assert.ok(
      container.innerHTML.includes(FOLDER_GLYPH_PATH),
      'a logo that fails to load degrades to the plain folder glyph',
    )

    await act(async () => {
      root.unmount()
    })
  }

  const suiteRun = main()
    .then(() => console.log('workspace type icon tests passed'))
    .catch((error) => {
      console.error(error)
      process.exitCode = 1
    })

  await suiteRun
})
