// The Electron half of an extension's hidden page: a window that nobody sees,
// holding the page's document, and the message port that the shell speaks to
// it over.
//
// The page is sandboxed as an extension's frame is:
//
//   * Its document comes from `studio-ext://hidden/<hash>`, which only the
//     pages' own session serves, and only from the documents that the shell
//     was handed (hidden-pages-shell.ts). It answers with the frame's policy
//     and `sandbox allow-scripts`, so the page has an opaque origin, reaches
//     no network and keeps nothing.
//   * Its session is its own and kept in memory: no cookie, cache or storage
//     of the app's, every request that is not its document or something it
//     made itself (`blob:`, `data:`) cancelled, and every permission refused.
//   * Its renderer is sandboxed, with context isolation and no Node. Its
//     preload exposes nothing; it only hands the page its port.
//   * It navigates nowhere and opens nothing.
//
// The window is not an app window: it is never shown, takes no focus, has no
// taskbar entry, and the code that looks for "a window the person uses" asks
// `isHiddenPageWindow` first. It paints although it is hidden, because a page
// that never paints never lays out what it is asked to measure, and its timers
// run at full speed in the background.

import { join } from 'node:path'

import {
  app,
  BrowserWindow,
  MessageChannelMain,
  session as electronSession,
  type MessagePortMain,
  type Session,
} from 'electron'

import { isHiddenPageErrorCode } from '../../../packages/extension-sdk/src/hidden-pages'
import { EXTENSION_FRAME_SCHEME, extensionFrameHeaderCsp } from '../../shared/extension-frames'
import {
  HIDDEN_PAGE_PORT_CHANNEL,
  HIDDEN_PAGE_START_TIMEOUT_MS,
  hiddenPageHashOf,
  hiddenPageUrl,
  type HiddenPagePortMessage,
} from '../../shared/hidden-pages'
import { copy } from '../../shared/copy'
import { HiddenPageStartError, type HiddenPageTransport } from './hidden-page-host'
import { createHiddenPageDocuments, createHiddenPagesShell } from './hidden-pages-shell'
import type { ShellHiddenPages } from '../../server/extensions/hidden-pages/hidden-page-bridge'

const words = copy.main.hiddenPages

/** The pages' session: in memory (no `persist:`), and theirs alone. */
const PARTITION = 'builddog-hidden-pages'

// Every hidden page window this process has open. The code that looks for a
// window the person uses (the one the tray reopens, the one a notification
// brings forward, whether any window is focused) leaves these out.
const hiddenPageWindows = new WeakSet<BrowserWindow>()

/** Is this window an extension's hidden page rather than one the person uses? */
export function isHiddenPageWindow(window: BrowserWindow): boolean {
  return hiddenPageWindows.has(window)
}

/** The documents the pages load, by hash (hidden-pages-shell.ts keeps them). */
export type HiddenPageDocumentSource = { get(hash: string): string | undefined }

let pagesSession: Session | null = null

/** The pages' session, made ready the first time that a page starts. */
function sessionFor(documents: HiddenPageDocumentSource): Session {
  if (pagesSession) return pagesSession
  const made = electronSession.fromPartition(PARTITION, { cache: false })
  made.protocol.handle(EXTENSION_FRAME_SCHEME, (request) => {
    const hash = hiddenPageHashOf(request.url)
    const html = request.method === 'GET' && hash !== null ? documents.get(hash) : undefined
    if (html === undefined) return new Response('not_found', { status: 404 })
    return new Response(html, {
      status: 200,
      headers: {
        'Content-Type': 'text/html; charset=utf-8',
        'Content-Security-Policy': extensionFrameHeaderCsp(null),
        'X-Content-Type-Options': 'nosniff',
        'Cache-Control': 'no-store',
      },
    })
  })
  // The policy already keeps the page off the network; this is the same rule
  // said a second time, by the session, for anything that the policy misses.
  made.webRequest.onBeforeRequest((details, callback) => {
    const own = hiddenPageHashOf(details.url) !== null || /^(?:blob|data|devtools):/u.test(details.url)
    callback({ cancel: !own })
  })
  made.setPermissionRequestHandler((_contents, _permission, callback) => callback(false))
  made.setPermissionCheckHandler(() => false)
  made.setDevicePermissionHandler(() => false)
  pagesSession = made
  return made
}

/** A message from the page, read as input: what the shell acts on, or null. */
export function readHiddenPagePortMessage(data: unknown): HiddenPagePortMessage | null {
  if (data === null || typeof data !== 'object') return null
  const message = data as Record<string, unknown>
  const text = (value: unknown, max: number): string =>
    (typeof value === 'string' ? value : String(value)).slice(0, max)
  switch (message.kind) {
    case 'ready':
      return { kind: 'ready' }
    case 'failed':
      return { kind: 'failed', message: text(message.message, 2000) }
    case 'log':
      return { kind: 'log', level: message.level === 'warn' ? 'warn' : 'error', message: text(message.message, 2000) }
    case 'answer':
      if (typeof message.id !== 'number') return null
      if (message.ok === true) return { kind: 'answer', id: message.id, ok: true, value: message.value }
      return {
        kind: 'answer',
        id: message.id,
        ok: false,
        code: isHiddenPageErrorCode(message.code) ? message.code : 'failed',
        message: text(message.message, 4000),
      }
    default:
      return null
  }
}

export type HiddenPageWindowDeps = {
  documents: HiddenPageDocumentSource
  log?: (message: string, details?: Record<string, unknown>) => void
}

/** One page's window, for one start: a page that crashed is started again with a fresh one. */
export function createHiddenPageWindowTransport(deps: HiddenPageWindowDeps): HiddenPageTransport {
  const log = deps.log ?? (() => {})
  const messageListeners = new Set<(message: HiddenPagePortMessage) => void>()
  const crashListeners = new Set<(reason: string) => void>()
  let win: BrowserWindow | null = null
  let port: MessagePortMain | null = null
  let failStart: ((error: HiddenPageStartError) => void) | null = null
  let ended = false

  function close(): void {
    ended = true
    const going = win
    win = null
    port?.close()
    port = null
    if (going && !going.isDestroyed()) going.destroy()
  }

  function crashed(reason: string): void {
    if (ended) return
    log('A hidden page’s window went away', { reason })
    const fail = failStart
    failStart = null
    close()
    fail?.(new HiddenPageStartError('crashed', reason))
    for (const listener of [...crashListeners]) listener(reason)
  }

  return {
    start(document) {
      return new Promise<void>((resolve, reject) => {
        const timer = setTimeout(
          () => crashed(words.didNotSayReady(HIDDEN_PAGE_START_TIMEOUT_MS / 1000)),
          HIDDEN_PAGE_START_TIMEOUT_MS,
        )
        failStart = (error) => {
          clearTimeout(timer)
          reject(error)
        }
        const page = new BrowserWindow({
          width: 1280,
          height: 800,
          show: false,
          skipTaskbar: true,
          focusable: false,
          // Without this a window that is never shown never paints, and the
          // page never lays out what it is asked to measure.
          paintWhenInitiallyHidden: true,
          webPreferences: {
            preload: join(__dirname, '../preload/hidden-page.js'),
            session: sessionFor(deps.documents),
            sandbox: true,
            contextIsolation: true,
            nodeIntegration: false,
            nodeIntegrationInSubFrames: false,
            webviewTag: false,
            spellcheck: false,
            navigateOnDragDrop: false,
            disableDialogs: true,
            // A page measures and renders when it is asked; a throttled timer
            // would turn a second's work into a minute's whenever the app is
            // in the background, which is most of when an agent works.
            backgroundThrottling: false,
          },
        })
        win = page
        hiddenPageWindows.add(page)
        const contents = page.webContents
        contents.setWindowOpenHandler(() => ({ action: 'deny' }))
        contents.on('will-navigate', (event) => event.preventDefault())
        contents.on('will-redirect', (event) => event.preventDefault())
        contents.on('render-process-gone', (_event, details) => crashed(`render-process-gone: ${details.reason}`))
        contents.on('unresponsive', () => crashed('unresponsive'))
        contents.on('did-fail-load', (_event, errorCode, errorDescription, _url, isMainFrame) => {
          if (isMainFrame) crashed(`did-fail-load: ${errorCode} ${errorDescription}`)
        })
        page.on('closed', () => {
          if (win === page) crashed(words.closedBeforeReady)
        })

        const { port1, port2 } = new MessageChannelMain()
        port = port1
        port1.on('message', (event) => {
          const message = readHiddenPagePortMessage(event.data)
          if (!message || ended) return
          if (message.kind === 'ready') {
            clearTimeout(timer)
            failStart = null
            resolve()
            return
          }
          if (message.kind === 'failed') {
            const fail = failStart
            failStart = null
            fail?.(new HiddenPageStartError('failed', message.message))
            return
          }
          for (const listener of [...messageListeners]) listener(message)
        })
        port1.start()
        // Its document is parsed, so its bootstrap listens: hand it the port.
        contents.once('dom-ready', () => {
          if (!ended && !contents.isDestroyed()) contents.postMessage(HIDDEN_PAGE_PORT_CHANNEL, null, [port2])
        })
        void page.loadURL(hiddenPageUrl(document.hash)).catch(() => undefined)
      })
    },

    post(message) {
      // not-copy: The host answers a call that it could not post as a crash of the page, and only logs this.
      if (!port || ended) throw new Error('The hidden page’s window is gone.')
      port.postMessage(message)
    },

    onMessage(listener) {
      messageListeners.add(listener)
      return () => messageListeners.delete(listener)
    },

    onCrashed(listener) {
      crashListeners.add(listener)
      return () => crashListeners.delete(listener)
    },

    stop() {
      if (ended) return
      const fail = failStart
      failStart = null
      close()
      fail?.(new HiddenPageStartError('crashed', words.closedBeforeReady))
    },
  }
}

/**
 * Call `onlyHiddenLeft` whenever the last window that the person uses closes
 * while hidden pages are open, so that the pages can close too: Electron
 * tells the app that every window closed only when none is left, and the
 * app's quit, tray and Dock all hang off that. Answers what stops watching.
 */
export function watchLastAppWindow(onlyHiddenLeft: () => void): () => void {
  const check = (): void => {
    const windows = BrowserWindow.getAllWindows().filter((window) => !window.isDestroyed())
    if (windows.length > 0 && windows.every((window) => isHiddenPageWindow(window))) onlyHiddenLeft()
  }
  // Checked on a later tick: `closed` fires while Electron still tears the window down.
  const onClosed = (): void => void setTimeout(check, 0)
  const watched = new WeakSet<BrowserWindow>()
  const observe = (window: BrowserWindow): void => {
    if (watched.has(window)) return
    watched.add(window)
    window.once('closed', onClosed)
  }
  for (const window of BrowserWindow.getAllWindows()) observe(window)
  const onCreated = (_event: unknown, created: BrowserWindow): void => observe(created)
  app.on('browser-window-created', onCreated)
  return () => app.off('browser-window-created', onCreated)
}

/**
 * The shell's hidden pages, each in its own window: what the Studio server
 * calls over the control channel. The pages close when the last window that
 * the person uses closes, so that they never keep the app open.
 */
export function createDesktopHiddenPages(
  log?: (message: string, details?: Record<string, unknown>) => void,
): ShellHiddenPages {
  const documents = createHiddenPageDocuments()
  const pages = createHiddenPagesShell({
    documents,
    transport: () => createHiddenPageWindowTransport({ documents, ...(log ? { log } : {}) }),
    ...(log ? { log } : {}),
  })
  watchLastAppWindow(() => pages.stopAll())
  return pages
}
