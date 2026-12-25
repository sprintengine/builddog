import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'

import { build } from 'esbuild'
import { test } from 'vitest'

import { buildSurfaceModules } from '../../../packages/extension-sdk/src/source-modules'
import { extensionFrameHash } from '../../server/extensions/frames/frame-document'
import { buildHiddenPageDocument } from '../../server/extensions/hidden-pages/hidden-page-document'

// A hidden page in a real Electron window, through the shell's own code: the
// registry, the host, the window and its session, and the preload, bundled as
// they are and driven as the server drives them. The page measures text with
// a 2D canvas and draws a PNG, as an extension's page would; it is also asked
// what its sandbox lets it reach, and its window is crashed under it.

// The extension's page, as its author writes it.
const ENTRY = String.raw`
export function mount(_root, studio) {
  const context = document.createElement('canvas').getContext('2d')
  console.warn('the page is up')
  studio.serve({
    measure: async ({ text, font }) => {
      context.font = font
      return { width: context.measureText(text).width }
    },
    png: async () => {
      const canvas = document.createElement('canvas')
      canvas.width = 20
      canvas.height = 10
      const draw = canvas.getContext('2d')
      draw.fillStyle = '#e0532f'
      draw.fillRect(0, 0, 20, 10)
      return { png: canvas.toDataURL('image/png').split(',')[1] }
    },
    sandbox: async () => {
      const out = { origin: String(self.origin), require: typeof require, process: typeof process }
      try { await fetch('https://example.com/'); out.fetch = 'reached' } catch (error) { out.fetch = 'refused' }
      try { localStorage.setItem('a', 'b'); out.storage = 'kept' } catch (error) { out.storage = 'refused' }
      try { document.cookie = 'a=b'; out.cookie = document.cookie === '' ? 'refused' : 'kept' } catch (error) { out.cookie = 'refused' }
      return out
    },
    boom: async () => { throw new Error('no canvas for that') },
    hang: () => new Promise(() => {}),
  })
}
`

// The Electron main process: the app's scheme privileges, then the shell's
// pages, called as the control channel calls them.
const PROBE = String.raw`
import { app, BrowserWindow, protocol } from 'electron'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { EXTENSION_FRAME_SCHEME_PRIVILEGES } from '../extension-frames/extension-frame-shell'
import { createDesktopHiddenPages, isHiddenPageWindow } from './hidden-page-window'

const dir = process.argv[process.argv.length - 1]
const input = JSON.parse(readFileSync(join(dir, 'input.json'), 'utf8'))
protocol.registerSchemesAsPrivileged([EXTENSION_FRAME_SCHEME_PRIVILEGES])
const done = (result: unknown) => process.stdout.write('PROBE ' + JSON.stringify(result) + '\n', () => app.exit(0))
setTimeout(() => done({ error: 'timed out' }), 60_000)
app.on('window-all-closed', () => {})
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))
const hiddenWindows = () => BrowserWindow.getAllWindows().filter((win) => !win.isDestroyed() && isHiddenPageWindow(win))

app.whenReady().then(async () => {
  const appWindow = new BrowserWindow({ show: false })
  const pages = createDesktopHiddenPages()
  const logs: unknown[] = []
  pages.onLog((line) => logs.push(line))
  const call = (method: string, params: unknown, extra: Record<string, unknown> = {}) =>
    pages.call({ extensionId: 'local.sketch', pageId: 'measure', hash: input.hash, method, params, timeoutMs: 10_000, ...extra })
  const r: Record<string, unknown> = {}
  r.missing = await call('measure', { text: 'Hello', font: '16px sans-serif' })
  r.small = await call('measure', { text: 'Hello', font: '16px sans-serif' }, { html: input.html })
  r.large = await call('measure', { text: 'Hello', font: '32px sans-serif' })
  r.png = await call('png', {})
  r.sandbox = await call('sandbox', {})
  r.unknown = await call('paint', {})
  r.thrown = await call('boom', {})
  r.windows = hiddenWindows().length
  r.appWindowsSeeThem = BrowserWindow.getAllWindows().length
  hiddenWindows()[0].webContents.forcefullyCrashRenderer()
  await sleep(300)
  r.afterCrash = await call('measure', { text: 'Hello', font: '16px sans-serif' })
  r.windowsAfterCrash = hiddenWindows().length
  r.timeout = await call('hang', {}, { timeoutMs: 500 })
  r.afterTimeout = await call('measure', { text: 'Hello', font: '16px sans-serif' })
  pages.stop('local.sketch')
  await sleep(200)
  r.windowsAfterStop = hiddenWindows().length
  await call('measure', { text: 'Hello', font: '16px sans-serif' })
  r.windowsAgain = hiddenWindows().length
  appWindow.destroy()
  await sleep(300)
  r.windowsAfterLastAppWindow = hiddenWindows().length
  r.logs = logs
  done(r)
}).catch((error) => done({ error: String(error && error.stack || error) }))
`

function electronBinary(): string | null {
  try {
    const root = dirname(createRequire(import.meta.url).resolve('electron/package.json'))
    const binary = join(root, 'dist', readFileSync(join(root, 'path.txt'), 'utf8').trim())
    return existsSync(binary) ? binary : null
  } catch {
    return null
  }
}

// Electron needs a display: on a Linux runner without one, there is no window to probe.
const ELECTRON = process.platform === 'linux' && !process.env.DISPLAY ? null : electronBinary()

type Answer = { ok: true; value: unknown } | { ok: false; code: string; message: string }

test.skipIf(!ELECTRON)(
  'live: a hidden page measures text and draws a PNG in its sandbox, and survives a crash, a timeout and a stop',
  { timeout: 120_000 },
  async () => {
    const graph = buildSurfaceModules('src/measure.js', (path) => (path === 'src/measure.js' ? ENTRY : null))
    assert.ok(graph.ok, graph.ok ? '' : graph.problem.message)
    const html = buildHiddenPageDocument({
      pageId: 'measure',
      entryPath: 'src/measure.js',
      modules: graph.modules,
      token: graph.token,
    })
    const dir = mkdtempSync(join(tmpdir(), 'hidden-page-live-'))
    try {
      mkdirSync(join(dir, 'main'))
      mkdirSync(join(dir, 'preload'))
      const here = dirname(new URL(import.meta.url).pathname)
      await build({
        stdin: { contents: PROBE, resolveDir: here, loader: 'ts', sourcefile: 'probe.ts' },
        bundle: true,
        platform: 'node',
        format: 'cjs',
        external: ['electron'],
        outfile: join(dir, 'main', 'probe.cjs'),
        logLevel: 'silent',
      })
      await build({
        entryPoints: [join(here, '../../preload/hidden-page.ts')],
        bundle: true,
        platform: 'node',
        format: 'cjs',
        external: ['electron'],
        outfile: join(dir, 'preload', 'hidden-page.js'),
        logLevel: 'silent',
      })
      writeFileSync(join(dir, 'input.json'), JSON.stringify({ html, hash: extensionFrameHash(html) }))
      const output = await new Promise<string>((resolve, reject) => {
        const child = spawn(
          ELECTRON!,
          [...(process.platform === 'linux' ? ['--no-sandbox'] : []), join(dir, 'main', 'probe.cjs'), dir],
          { env: { ...process.env, ELECTRON_RUN_AS_NODE: '' }, stdio: ['ignore', 'pipe', 'ignore'] },
        )
        let text = ''
        child.stdout.on('data', (chunk: Buffer) => void (text += chunk.toString('utf8')))
        child.on('error', reject)
        child.on('exit', () => resolve(text))
      })
      const line = output.split('\n').find((entry) => entry.startsWith('PROBE '))
      assert.ok(line, `the probe answered: ${output.slice(0, 500)}`)
      const r = JSON.parse(line.slice('PROBE '.length)) as Record<string, Answer | number | unknown[]> & {
        error?: string
      }
      assert.equal(r.error, undefined, r.error)
      const value = (answer: unknown): unknown => {
        assert.ok((answer as Answer).ok, JSON.stringify(answer))
        return (answer as { value: unknown }).value
      }
      const code = (answer: unknown): string => {
        assert.equal((answer as Answer).ok, false, JSON.stringify(answer))
        return (answer as { code: string }).code
      }

      // The first call names a document that the shell does not hold yet.
      assert.equal(code(r.missing), 'document_missing')
      // The canvas measures, and a larger font is wider.
      const small = (value(r.small) as { width: number }).width
      const large = (value(r.large) as { width: number }).width
      assert.ok(small > 0, `measured ${small}`)
      assert.ok(large > small * 1.5, `${large} is about twice ${small}`)
      // A PNG drawn in the page comes back as base64.
      const png = (value(r.png) as { png: string }).png
      assert.equal(Buffer.from(png, 'base64').subarray(1, 4).toString('latin1'), 'PNG')
      // The sandbox: an opaque origin, no network, no storage, no Node.
      assert.deepEqual(value(r.sandbox), {
        origin: 'null',
        require: 'undefined',
        process: 'undefined',
        fetch: 'refused',
        storage: 'refused',
        cookie: 'refused',
      })
      assert.equal(code(r.unknown), 'unknown_method')
      assert.equal(code(r.thrown), 'failed')
      assert.match((r.thrown as { message: string }).message, /no canvas for that/u)
      assert.equal(r.windows, 1)
      // A crashed page starts again for the next call.
      assert.equal((value(r.afterCrash) as { width: number }).width, small)
      assert.equal(r.windowsAfterCrash, 1)
      // A call that times out leaves the page serving the next one.
      assert.equal(code(r.timeout), 'timeout')
      assert.equal((value(r.afterTimeout) as { width: number }).width, small)
      // A stop closes the window; the next call opens one again.
      assert.equal(r.windowsAfterStop, 0)
      assert.equal(r.windowsAgain, 1)
      // The last window that a person uses closing takes the pages with it.
      assert.equal(r.windowsAfterLastAppWindow, 0)
      // What the page printed reached the shell's listeners.
      assert.ok(
        (r.logs as Array<{ message: string }>).some((entry) => entry.message === 'the page is up'),
        JSON.stringify(r.logs),
      )
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  },
)
