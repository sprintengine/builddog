import { expect, test } from 'vitest'
import { EXTENSION_FRAME_HASH_PATTERN } from './extension-frames'
import { SEALED_VISUAL_CHANNEL } from './sealed-visual'
import { VISUAL_HOST_DOCUMENT, VISUAL_HOST_NAME, VISUAL_HOST_POLICY } from './sealed-visual-host'

test('the page runs scripts in an opaque origin and loads nothing, frames included', () => {
  expect(VISUAL_HOST_POLICY).toMatch(/^default-src 'none'; script-src 'unsafe-inline';/u)
  expect(VISUAL_HOST_POLICY).toMatch(/; sandbox allow-scripts$/u)
  expect(VISUAL_HOST_POLICY).not.toMatch(/https?:|connect-src|frame-src|unsafe-eval|blob:|allow-same-origin/u)
  // No document that a window stages can take its name.
  expect(EXTENSION_FRAME_HASH_PATTERN.test(VISUAL_HOST_NAME)).toBe(false)
})

type Sent = { to: string; data: Record<string, unknown> }

/** The page's script, run over a stand-in window whose app and visual the test speaks for. */
function page() {
  const sent: Sent[] = []
  const windowOf = (to: string) => ({ postMessage: (data: Record<string, unknown>) => void sent.push({ to, data }) })
  const app = windowOf('app')
  const visual = windowOf('visual')
  let hear: (event: unknown) => void = () => undefined
  let loaded: () => void = () => undefined
  const frames: Array<Record<string, unknown>> = []
  const document = {
    documentElement: { style: {} as Record<string, string> },
    createElement: () => {
      const frame: Record<string, unknown> = {
        contentWindow: visual,
        attributes: {} as Record<string, string>,
        setAttribute: (name: string, value: string) =>
          void ((frame.attributes as Record<string, string>)[name] = value),
        addEventListener: (_: string, listener: () => void) => void (loaded = listener),
      }
      frames.push(frame)
      return frame
    },
    body: { appendChild: () => undefined },
  }
  const window = { parent: app, addEventListener: (_: string, listener: typeof hear) => void (hear = listener) }
  const script = VISUAL_HOST_DOCUMENT.slice(
    VISUAL_HOST_DOCUMENT.indexOf('<script>') + '<script>'.length,
    VISUAL_HOST_DOCUMENT.lastIndexOf('</script>'),
  )
  new Function('window', 'document', script)(window, document)
  const post = (source: unknown, data: Record<string, unknown>) =>
    hear({ source, data: { channel: SEALED_VISUAL_CHANNEL, ...data } })
  return { sent, app, visual, frames, document, post, load: () => loaded() }
}

test('it draws the one visual that the app sends, in a frame sandboxed to scripts', () => {
  const { frames, app, post } = page()
  post({}, { type: 'draw', html: '<p>not the app</p>' })
  expect(frames).toHaveLength(0)
  post(app, { type: 'draw', html: '<p>one</p>', title: 'One' })
  post(app, { type: 'draw', html: '<p>two</p>' })
  expect(frames).toHaveLength(1)
  expect(frames[0]).toMatchObject({ srcdoc: '<p>one</p>', attributes: { sandbox: 'allow-scripts', title: 'One' } })
})

test('a theme that comes while the visual loads reaches it once it can hear', () => {
  const { sent, app, post, load, document } = page()
  post(app, { type: 'draw', html: '<p>one</p>' })
  post(app, { type: 'theme', colorScheme: 'dark' })
  expect(sent).toEqual([])
  expect(document.documentElement.style.colorScheme).toBe('dark')
  load()
  expect(sent).toEqual([{ to: 'visual', data: { channel: SEALED_VISUAL_CHANNEL, type: 'theme', colorScheme: 'dark' } }])
})

test('it passes messages between the app and the visual, and nobody else', () => {
  const { sent, app, visual, post, load } = page()
  post(app, { type: 'draw', html: '<p>one</p>' })
  load()
  post(visual, { type: 'height', height: 40 })
  post(app, { type: 'pick-at', id: 1 })
  post({}, { type: 'height', height: 9 })
  post(app, { channel: 'other', type: 'pick-at', id: 2 })
  expect(sent.map(({ to, data }) => [to, data.type])).toEqual([
    ['app', 'height'],
    ['visual', 'pick-at'],
  ])
})

test('whether the app wants right-clicks reaches the visual once it can hear, and each change after', () => {
  const { sent, app, post, load } = page()
  post(app, { type: 'draw', html: '<p>one</p>' })
  post(app, { type: 'right-clicks', wanted: true })
  expect(sent).toEqual([])
  load()
  post(app, { type: 'right-clicks', wanted: false })
  expect(sent.map(({ to, data }) => [to, data.wanted])).toEqual([
    ['visual', true],
    ['visual', false],
  ])
})
