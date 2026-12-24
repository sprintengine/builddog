import { BrowserWindow, type IpcMainInvokeEvent } from 'electron'
import { copy } from '../../shared/copy'

// Who is asking. An IPC handler that changes what runs on this machine —
// installing an extension, writing an MCP server into an agent CLI's config —
// should answer only the app's own window, not whatever else happens to hold
// a handle on the preload: a subframe (an embedded page, a module's iframe),
// a webview guest, or a window that has navigated somewhere it should not be.
//
// The app's windows load exactly one document, the renderer's index.html:
// from the dev server's origin under `electron-vite dev`, from a file: URL in
// a packaged build (window-factory.ts). Everything else, such as the browser
// pane's windows on the web, is not the app asking.

// The dev server the renderer is served from, when there is one.
function devRendererOrigin(): string | null {
  const url = process.env['ELECTRON_RENDERER_URL']
  if (!url) return null
  try {
    return new URL(url).origin
  } catch {
    return null
  }
}

/** The name of the document `url` is, when this build serves it from where the app's documents are; else null. */
function appDocumentName(url: string): string | null {
  let parsed: URL
  try {
    parsed = new URL(url)
  } catch {
    return null
  }
  const devOrigin = devRendererOrigin()
  if (devOrigin) return parsed.origin === devOrigin ? parsed.pathname.slice(1) || RENDERER_DOCUMENT : null
  if (parsed.protocol !== 'file:') return null
  return /\/renderer\/([^/]+)$/.exec(parsed.pathname)?.[1] ?? null
}

const RENDERER_DOCUMENT = 'index.html'

// Every document the app loads in a window of its own with one of its
// preloads attached: the workspace and aux windows' renderer, and the launch
// plate.
const APP_DOCUMENTS: ReadonlySet<string | null> = new Set([RENDERER_DOCUMENT, 'splash.html'])

export function isAppRendererUrl(url: string): boolean {
  return appDocumentName(url) === RENDERER_DOCUMENT
}

/** Whether `url` is one of the app's own documents (`APP_DOCUMENTS`), wherever this build serves them from. */
export function isAppDocumentUrl(url: string): boolean {
  return APP_DOCUMENTS.has(appDocumentName(url))
}

// The shape this reads, so a test can hand it a plain object.
type SenderEvent = Pick<IpcMainInvokeEvent, 'sender' | 'senderFrame'>

/** The URL of the top-level document asking from a window of its own, or null. */
function windowDocumentUrl(event: SenderEvent | null | undefined): string | null {
  const frame = event?.senderFrame
  // Null once the frame has navigated away or been destroyed: nobody to
  // answer, and certainly nobody to trust.
  if (!frame) return null
  // The top-level document only; a subframe is somebody else's page.
  if (frame.parent !== null) return null
  // A BrowserWindow's own contents; a webview guest has no window of its own.
  if (!event.sender || !BrowserWindow.fromWebContents(event.sender)) return null
  return frame.url
}

export function isAppSender(event: SenderEvent | null | undefined): boolean {
  const url = windowDocumentUrl(event)
  return url !== null && isAppRendererUrl(url)
}

/**
 * Whether any of the app's own windows is asking: the floor every IPC handler
 * stands on (`ipc-sender-guard.ts`). The same tests as `isAppSender`, but for
 * the document, which may be any of the app's own; a handler that changes
 * what runs on this machine still asks `assertAppSender` for the renderer
 * itself.
 */
export function isAppWindowSender(event: SenderEvent | null | undefined): boolean {
  const url = windowDocumentUrl(event)
  return url !== null && isAppDocumentUrl(url)
}

export class ForeignIpcSenderError extends Error {
  constructor() {
    super(copy.main.ipc.ipcSender.thisRequestDidNotCome)
  }
}

export function assertAppSender(event: SenderEvent | null | undefined): void {
  if (!isAppSender(event)) throw new ForeignIpcSenderError()
}
