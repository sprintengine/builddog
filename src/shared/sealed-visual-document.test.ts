// @vitest-environment jsdom
import { expect, test } from 'vitest'
import { SEALED_VISUAL_CHANNEL, SEALED_VISUAL_URL_PREFIX } from './sealed-visual'
import {
  asVisualParts,
  buildScriptedVisualDocument,
  hasVisualScript,
  readVisualParts,
  SEALED_VISUAL_POLICY,
  visualPartsScript,
} from './sealed-visual-document'
import { MAX_VISUAL_SOURCE, VISUAL_EMPTY, VISUAL_TOO_LARGE, type VisualTheme } from './visual-document'

const theme: VisualTheme = { variables: { '--fg': 'rgb(50, 60, 70)', '--chart-1': 'rgb(7, 126, 240)' } }

function build(source: string) {
  const result = buildScriptedVisualDocument(source, theme)
  if ('error' in result) throw new Error(`refused: ${result.error}`)
  return { ...result, doc: new DOMParser().parseFromString(result.html, 'text/html') }
}

const sortable = `<h3>Open bugs by team</h3>
<table id="t"><tr><th>Team</th><th>Open</th></tr><tr><td>Web</td><td>12</td></tr></table>
<script>document.getElementById('t').addEventListener('click', () => {})</script>`

test('only a block with a script element takes the sealed road', () => {
  expect(hasVisualScript(sortable)).toBe(true)
  expect(hasVisualScript('<SCRIPT src="x"></SCRIPT>')).toBe(true)
  expect(hasVisualScript('<svg><rect fill="var(--chart-1)"/></svg>')).toBe(false)
  // Prose about scripts, or a handler with no script element, stays static.
  expect(hasVisualScript('<p>&lt;script&gt; is not allowed</p><p onclick="x()">x</p>')).toBe(false)
  expect(hasVisualScript('<p>a <scripture> reading</p>')).toBe(false)
})

test('the policy refuses every load and allows only inline script and style', () => {
  expect(SEALED_VISUAL_POLICY).toBe(
    "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:; font-src data:; form-action 'none'; base-uri 'none'",
  )
  expect(SEALED_VISUAL_POLICY).not.toMatch(/https?:|connect-src|frame-src|unsafe-eval|blob:|\*/)
})

test('the document opens with the policy, then the reporter, then the visual in order', () => {
  const { doc, title, url, html } = build(sortable)
  const first = doc.head.firstElementChild
  expect(first?.getAttribute('http-equiv')).toBe('Content-Security-Policy')
  expect(first?.getAttribute('content')).toBe(SEALED_VISUAL_POLICY)
  const scripts = [...doc.querySelectorAll('script')]
  expect(scripts).toHaveLength(2)
  expect(scripts[0].parentElement).toBe(doc.head)
  expect(scripts[0].textContent).toContain("type: 'height'")
  expect(scripts[1].textContent).toContain("getElementById('t')")
  expect(doc.querySelector('table td')?.textContent).toBe('Web')
  // Coloured with the theme of the draw it was built in.
  expect(doc.head.querySelector('style')?.textContent).toContain('--chart-1: rgb(7, 126, 240);')
  expect(title).toBe('Open bugs by team')
  expect(url.startsWith(SEALED_VISUAL_URL_PREFIX)).toBe(true)
  expect(decodeURIComponent(url.slice(SEALED_VISUAL_URL_PREFIX.length))).toBe(html)
})

test('elements that load, frame, refresh or re-base a document are taken out', () => {
  const { doc } = build(`<html><head>
<meta http-equiv="refresh" content="0;url=https://example.com/">
<base href="https://example.com/"><link rel="stylesheet" href="https://example.com/a.css">
<style>.x { color: var(--fg) }</style><script>window.ready = true</script></head>
<body><p class="x">Hi</p><iframe src="https://example.com/"></iframe><object data="x"></object>
<embed src="x"><button>Toggle</button><script>window.later = 1</script></body></html>`)
  // Only the policy's own meta is left.
  expect([...doc.querySelectorAll('meta')].map((meta) => meta.getAttribute('http-equiv'))).toEqual([
    'Content-Security-Policy',
  ])
  expect(doc.querySelectorAll('base, link, iframe, object, embed')).toHaveLength(0)
  // Its own styles, scripts and controls stay.
  expect(doc.head.textContent).toContain('.x { color: var(--fg) }')
  expect(doc.head.textContent).toContain('window.ready = true')
  expect(doc.body.querySelector('button')?.textContent).toBe('Toggle')
  expect(doc.body.textContent).toContain('window.later = 1')
})

test('one size limit, and a block with nothing to draw or run, are refused', () => {
  const large = `<script></script><p>${'x'.repeat(MAX_VISUAL_SOURCE)}</p>`
  expect(buildScriptedVisualDocument(large, theme)).toEqual({ error: VISUAL_TOO_LARGE })
  expect(buildScriptedVisualDocument('<meta http-equiv="refresh" content="0">', theme)).toEqual({
    error: VISUAL_EMPTY,
  })
  // A script that builds everything itself has something to run.
  expect('error' in buildScriptedVisualDocument('<div id="r"></div><script>r.textContent = 1</script>', theme)).toBe(
    false,
  )
})

test('the parts script is the parser itself, and runs on its own in another window', () => {
  const source = `<head><title>Sorted</title><link rel="stylesheet" href="https://example.com/x.css"><style>p{}</style></head>${sortable}<iframe src="https://example.com"></iframe>`
  // Evaluated with nothing from this module in scope, as a window's
  // executeJavaScript evaluates it.
  const remote = asVisualParts(new Function(`return ${visualPartsScript(source)}`)())
  expect(remote).toEqual(readVisualParts(source, 'meta, base, link, iframe, frame, frameset, object, embed, portal'))
  expect(remote?.title).toBe('Sorted')
  expect(remote?.body).not.toContain('iframe')
  expect(remote?.head).not.toContain('link')
  expect(asVisualParts({ head: '', body: 1, title: '', empty: false })).toBeNull()
  expect(asVisualParts('nope')).toBeNull()
})

/** The reporter, run over a window of the test's own, where an event can be the person's. */
function reporter(source: string) {
  const { doc } = build(source)
  const sent: Array<Record<string, unknown>> = []
  const host = { postMessage: (data: Record<string, unknown>) => void sent.push(data) }
  type Listener = (event: unknown) => void
  const listeners: Array<{ type: string; listener: Listener; capture: boolean }> = []
  let words = ''
  const window = {
    parent: host,
    getSelection: () => words,
    addEventListener: (type: string, listener: Listener, capture = false) => {
      if (!listeners.some((each) => each.type === type && each.listener === listener && each.capture === capture))
        listeners.push({ type, listener, capture })
    },
    removeEventListener: (type: string, listener: Listener, capture = false) => {
      const at = listeners.findIndex(
        (each) => each.type === type && each.listener === listener && each.capture === capture,
      )
      if (at >= 0) listeners.splice(at, 1)
    },
  }
  new Function('window', 'document', doc.head.querySelector('script')!.textContent!)(window, doc)
  const fire = (type: string, event: Record<string, unknown>) => {
    // As a browser does: those that catch it on its way in, then the ones it bubbles up to.
    for (const capture of [true, false])
      for (const each of listeners.filter((one) => one.type === type && one.capture === capture)) each.listener(event)
  }
  const rightClick = (selector: string, over: Record<string, unknown> = {}) => {
    const event = {
      isTrusted: true,
      defaultPrevented: false,
      target: doc.querySelector(selector),
      clientX: 12,
      clientY: 30,
      preventDefault: () => void (event.defaultPrevented = true),
      ...over,
    }
    fire('contextmenu', event)
    return event.defaultPrevented
  }
  return {
    sent,
    window,
    rightClick,
    press: (type: string) => fire(type, {}),
    select: (next: string) => void (words = next),
    want: (wanted: unknown) =>
      fire('message', { source: host, data: { channel: SEALED_VISUAL_CHANNEL, type: 'right-clicks', wanted } }),
  }
}

const drawing =
  '<p id="plan">Pro</p><a id="more" href="https://example.com/">More</a><input id="code"><script></script>'

test('a right-click is reported only once the app asks, for the person’s own, and as a place alone', () => {
  const { sent, rightClick, want } = reporter(drawing)
  expect(rightClick('#plan')).toBe(false)
  want(true)
  expect(rightClick('#plan', { isTrusted: false })).toBe(false)
  expect(sent).toEqual([])
  expect(rightClick('#plan')).toBe(true)
  expect(sent).toEqual([{ channel: SEALED_VISUAL_CHANNEL, type: 'right-click', x: 12, y: 30 }])
  want(false)
  expect(rightClick('#plan')).toBe(false)
  expect(sent).toHaveLength(1)
})

test('a visual that answers a right-click itself keeps it, however late it listens', () => {
  const { sent, window, rightClick, want } = reporter(drawing)
  want(true)
  rightClick('#plan')
  const own = (event: unknown) => (event as { preventDefault: () => void }).preventDefault()
  window.addEventListener('contextmenu', own)
  expect(rightClick('#plan')).toBe(true)
  expect(sent).toHaveLength(1)
  window.removeEventListener('contextmenu', own)
  rightClick('#plan')
  expect(sent).toHaveLength(2)
})

test('a right-click on something to copy or type in is left to the menu that was there', () => {
  const { sent, rightClick, want, select, press } = reporter(drawing)
  want(true)
  expect(rightClick('#more')).toBe(false)
  expect(rightClick('#code')).toBe(false)
  select('Pro')
  press('mousedown')
  expect(rightClick('#plan')).toBe(false)
  press('mouseup')
  expect(rightClick('#plan')).toBe(false)
  expect(sent).toEqual([])
  // A Mac selects the word under a right-click by itself, which is not a selection to keep.
  select('')
  press('mousedown')
  select('Pro')
  expect(rightClick('#plan')).toBe(true)
  expect(sent).toHaveLength(1)
})
