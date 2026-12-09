import { clipboard, ClipboardItem, type IpcMain } from 'electron'

/**
 * The most either flavour of a rich write may carry, in UTF-16 units. A whole
 * transcript copied as one stays far below it; a renderer handing main more
 * than this is not copying something a person could read.
 */
export const MAX_RICH_CLIPBOARD_CHARS = 16 * 1024 * 1024

export type RichClipboardPayload = { text: string; html: string }

/**
 * What `clipboard:write-rich` accepts: an object holding a string `text` and a
 * string `html`, each within the size above. Anything else throws, so a bad
 * call rejects in the renderer rather than writing half a clipboard.
 */
export function richClipboardPayload(value: unknown): RichClipboardPayload {
  if (typeof value !== 'object' || value === null) {
    // not-copy: Only a window that ignores the typed preload API sends a payload of the wrong shape, and the error names the channel for a developer.
    throw new TypeError('clipboard:write-rich expects { text, html }')
  }
  const { text, html } = value as Record<string, unknown>
  if (typeof text !== 'string' || typeof html !== 'string') {
    // not-copy: Only a window that ignores the typed preload API sends a payload of the wrong shape, and the error names the channel for a developer.
    throw new TypeError('clipboard:write-rich expects string text and html')
  }
  if (text.length > MAX_RICH_CLIPBOARD_CHARS || html.length > MAX_RICH_CLIPBOARD_CHARS) {
    // not-copy: The size limit sits far above anything a person copies, so only a broken window reaches it, and the error names the channel for a developer.
    throw new RangeError('clipboard:write-rich payload is too large')
  }
  return { text, html }
}

/**
 * The most a picture's PNG may carry, in base64 characters (about 48 MB of
 * image). A screenshot of the largest screen stays far below it.
 */
export const MAX_IMAGE_CLIPBOARD_BASE64 = 64 * 1024 * 1024

export type ImageClipboardPayload = { pngBase64: string; text?: string; html?: string }

/**
 * What `clipboard:write-image` accepts: a PNG as base64, and the words that go
 * with it when a message is copied whole. Anything else throws, as a bad rich
 * write does.
 */
export function imageClipboardPayload(value: unknown): ImageClipboardPayload {
  if (typeof value !== 'object' || value === null) {
    // not-copy: Only a window that ignores the typed preload API sends a payload of the wrong shape, and the error names the channel for a developer.
    throw new TypeError('clipboard:write-image expects { pngBase64, text?, html? }')
  }
  const { pngBase64, text, html } = value as Record<string, unknown>
  if (
    typeof pngBase64 !== 'string' ||
    !/^[A-Za-z0-9+/]+={0,2}$/.test(pngBase64) ||
    (text !== undefined && typeof text !== 'string') ||
    (html !== undefined && typeof html !== 'string')
  ) {
    // not-copy: Only a window that ignores the typed preload API sends a payload of the wrong shape, and the error names the channel for a developer.
    throw new TypeError('clipboard:write-image expects base64 PNG data and string text and html')
  }
  if (
    pngBase64.length > MAX_IMAGE_CLIPBOARD_BASE64 ||
    (text?.length ?? 0) > MAX_RICH_CLIPBOARD_CHARS ||
    (html?.length ?? 0) > MAX_RICH_CLIPBOARD_CHARS
  ) {
    // not-copy: The size limit sits far above anything a person copies, so only a broken window reaches it, and the error names the channel for a developer.
    throw new RangeError('clipboard:write-image payload is too large')
  }
  return { pngBase64, ...(text ? { text } : {}), ...(html ? { html } : {}) }
}

export function registerClipboardIpc(ipcMain: IpcMain): void {
  ipcMain.handle('clipboard:read-text', () => clipboard.readText())
  ipcMain.handle('clipboard:write-text', (_event, text: unknown) => {
    if (typeof text !== 'string') {
      // not-copy: Only a window that ignores the typed preload API sends a payload of the wrong shape, and the error names the channel for a developer.
      throw new TypeError('clipboard:write-text expects a string payload')
    }
    return clipboard.writeText(text)
  })
  // Both flavours in one write, from main: the renderer's own rich write
  // (`navigator.clipboard.write`) asks the window's permission handler, which
  // refuses it, and needs the page focused besides, so a copy from a menu or a
  // glyph would land as plain text or not at all.
  ipcMain.handle('clipboard:write-rich', (_event, payload: unknown) => {
    const { text, html } = richClipboardPayload(payload)
    return clipboard.write([new ClipboardItem({ 'text/plain': text, 'text/html': html })])
  })
  // A picture, with a message's words beside it when it is copied whole, in
  // one item: a paste into a chat or an image editor takes the picture, and a
  // paste into a text field takes the words.
  ipcMain.handle('clipboard:write-image', (_event, payload: unknown) => {
    const { pngBase64, text, html } = imageClipboardPayload(payload)
    return clipboard.write([
      new ClipboardItem({
        'image/png': new Blob([Buffer.from(pngBase64, 'base64')], { type: 'image/png' }),
        ...(text ? { 'text/plain': text } : {}),
        ...(html ? { 'text/html': html } : {}),
      }),
    ])
  })
}
