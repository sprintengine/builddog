// A picture on the clipboard, from wherever the app shows one: a sent image's
// right-click, and a message copied whole.
//
// The clipboard is written as a PNG whatever the picture was sent as, because
// PNG is the one image type every clipboard and every paste target takes. In
// the app the write goes through main, as the text writes do (the window
// refuses the page's own clipboard permission); a browser tab uses the
// browser's clipboard, where a click is permission enough.

/** A picture as the chat holds one: its type and its bytes as base64. */
export type ClipboardImage = { mediaType: string; dataBase64: string }

/** The picture that a `data:` URL holds, or null for one that is on the web. */
export function pictureBytes(src: string): ClipboardImage | null {
  const found = /^data:([^;,]+);base64,(.*)$/su.exec(src)
  return found && { mediaType: found[1], dataBase64: found[2].replace(/\s/gu, '') }
}

/** The picture as PNG base64: as it is when it is one already, else redrawn. */
async function pngBase64(image: ClipboardImage): Promise<string> {
  if (image.mediaType.split(';', 1)[0]?.trim().toLowerCase() === 'image/png') return image.dataBase64
  const picture = new Image()
  picture.src = `data:${image.mediaType};base64,${image.dataBase64}`
  await picture.decode()
  const canvas = document.createElement('canvas')
  canvas.width = picture.naturalWidth
  canvas.height = picture.naturalHeight
  const context = canvas.getContext('2d')
  // not-copy: Caught a few lines below, where a failed copy is reported in the toast's own words.
  if (!context) throw new Error('no canvas to redraw the picture on')
  context.drawImage(picture, 0, 0)
  return canvas.toDataURL('image/png').replace(/^data:image\/png;base64,/u, '')
}

// On the HTML of a message copied with its picture, so that a paste into a
// composer knows the picture is part of the message, not a drawing of the words.
const COPIED_MESSAGE_ATTRIBUTE = 'data-builddog-message'

/** Whether this clipboard HTML is a message copied from a chat with its picture. */
export function isCopiedMessageHtml(html: string): boolean {
  return html.includes(COPIED_MESSAGE_ATTRIBUTE)
}

export function bytesOfBase64(base64: string): Uint8Array<ArrayBuffer> {
  const binary = atob(base64)
  const bytes = new Uint8Array(binary.length)
  for (let index = 0; index < binary.length; index++) bytes[index] = binary.charCodeAt(index)
  return bytes
}

/**
 * Writes the picture, with the words that go with it when there are any.
 * Resolves false where it could not be written, so a caller with words can
 * still copy those; never throws.
 */
export async function writeClipboardImage(
  image: ClipboardImage,
  words: { text?: string; html?: string } = {},
): Promise<boolean> {
  try {
    const png = await pngBase64(image)
    const text = words.text || undefined
    const html = text && words.html ? `<div ${COPIED_MESSAGE_ATTRIBUTE}="">${words.html}</div>` : undefined
    const bridge = typeof window === 'undefined' ? undefined : window.api?.clipboardWriteImage
    if (typeof bridge === 'function') {
      await bridge({ pngBase64: png, ...(text ? { text } : {}), ...(html ? { html } : {}) })
      return true
    }
    if (typeof ClipboardItem !== 'function' || typeof navigator.clipboard?.write !== 'function') return false
    await navigator.clipboard.write([
      new ClipboardItem({
        'image/png': new Blob([bytesOfBase64(png)], { type: 'image/png' }),
        ...(text ? { 'text/plain': new Blob([text], { type: 'text/plain' }) } : {}),
        ...(html ? { 'text/html': new Blob([html], { type: 'text/html' }) } : {}),
      }),
    ])
    return true
  } catch {
    return false
  }
}
