// Reading, sizing and validating the images a chat turn carries.

import {
  ATTACHABLE_IMAGE_TYPES as SHARED_ATTACHABLE_IMAGE_TYPES,
  ATTACHMENT_JPEG_QUALITY,
  ATTACHMENT_JPEG_SOURCE_QUALITY,
  MAX_ATTACHMENT_BYTES,
  MAX_ATTACHMENTS_PER_TURN,
  scaledImageDimensions,
} from '../../../../../shared/conversation-attachments'
import type { CommentedPicture } from '../../../../../shared/chat-quotes'
import type { ConversationImageAttachment } from '../../../../../shared/conversation-runtime'
import { drawRings } from '../../../../../shared/picture-rings'
import { isDngFile } from '../../../utils/imageFileTransfer'
import { copy } from '../../../../../shared/copy'

// ── Image attachments (D3/1774) ─────────────────────────────────────────────

// The three boundary limits are the shared declaration in
// src/shared/conversation-attachments.ts, which the send-turn IPC boundary
// enforces from the same constants (1810). Re-exported under the names this
// module's other consumers already import.
export const ATTACHABLE_IMAGE_TYPES: readonly string[] = SHARED_ATTACHABLE_IMAGE_TYPES
export { MAX_ATTACHMENT_BYTES, MAX_ATTACHMENTS_PER_TURN }

export function isAttachableImageType(mediaType: string): boolean {
  return ATTACHABLE_IMAGE_TYPES.includes(mediaType)
}

// Decoded byte length of a base64 payload, without allocating the buffer.
export function base64ByteLength(base64: string): number {
  const padding = base64.endsWith('==') ? 2 : base64.endsWith('=') ? 1 : 0
  return Math.max(0, Math.floor((base64.length * 3) / 4) - padding)
}

export function formatAttachmentBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  // Rounded first, so just under a megabyte reads 1.0 MB, not 1024 KB.
  if (Math.round(bytes / 1024) < 1024) return `${Math.round(bytes / 1024)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

// Why this file cannot join the turn, or null when it can. Type and count are
// knowable before the file is read; the byte ceiling is only decidable after
// downscaling, so it is checked there instead of here.
export function attachmentRejection(file: { name?: string; type: string }, currentCount: number): string | null {
  if (!isAttachableImageType(file.type) || isDngFile({ name: file.name ?? '', type: file.type })) {
    return copy.panels.agentChat.imageAttachments.isNotAnImageClaudeCanRead(file.name)
  }
  if (currentCount >= MAX_ATTACHMENTS_PER_TURN) {
    return copy.panels.agentChat.imageAttachments.aMessageCanCarryAtMost(MAX_ATTACHMENTS_PER_TURN)
  }
  return null
}

// Split a `data:` URL into the pieces the IPC boundary wants: the media type
// and the raw base64 payload with no prefix. Returns null for anything that is
// not a base64 data URL.
export function splitImageDataUrl(dataUrl: string): { mediaType: string; dataBase64: string } | null {
  const match = /^data:([^;,]+);base64,(.*)$/s.exec(dataUrl)
  if (!match) return null
  const [, mediaType, dataBase64] = match
  if (!mediaType || !dataBase64) return null
  return { mediaType, dataBase64 }
}

function readFileAsDataUrl(file: Blob & { name?: string }): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onload = () => resolve(typeof reader.result === 'string' ? reader.result : '')
    reader.onerror = () => reject(new Error(copy.panels.agentChat.imageAttachments.couldNotRead(file.name)))
    reader.readAsDataURL(file)
  })
}

function canvasToBlob(canvas: HTMLCanvasElement, type: string, quality?: number): Promise<Blob | null> {
  return new Promise((resolve) => canvas.toBlob(resolve, type, quality))
}

function loadImageElement(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new Image()
    // A canvas gives nothing back of a picture on the web unless its site allows it.
    if (/^https?:/iu.test(src)) image.crossOrigin = 'anonymous'
    image.onload = () => resolve(image)
    image.onerror = () => reject(new Error(copy.panels.agentChat.imageAttachments.thatImageCouldNotBe))
    image.src = src
  })
}

// The image at `target`'s size, encoded to fit the boundary's ceiling, with
// what `over` draws on top of it.
async function resampled(
  image: HTMLImageElement,
  target: { width: number; height: number },
  file: { type: string; name: string },
  over?: (context: CanvasRenderingContext2D) => void,
): Promise<Blob> {
  const canvas = document.createElement('canvas')
  canvas.width = target.width
  canvas.height = target.height
  const context = canvas.getContext('2d')
  if (!context) throw new Error(copy.panels.agentChat.imageAttachments.thisWindowCannotResizeImages)
  context.drawImage(image, 0, 0, target.width, target.height)
  over?.(context)

  // Keep the source encoding when it can hold the image; fall back to JPEG only
  // when the re-encode is still over budget (JPEG drops alpha, so it is the
  // second choice, not the default). Encoded off the main thread, measured as
  // bytes, and only the encoding that is sent is turned into base64.
  let encoded =
    file.type === 'image/jpeg'
      ? await canvasToBlob(canvas, 'image/jpeg', ATTACHMENT_JPEG_SOURCE_QUALITY)
      : await canvasToBlob(canvas, 'image/png')
  if (encoded && encoded.size > MAX_ATTACHMENT_BYTES && file.type !== 'image/jpeg')
    encoded = await canvasToBlob(canvas, 'image/jpeg', ATTACHMENT_JPEG_QUALITY)
  if (!encoded) throw new Error(copy.panels.agentChat.imageAttachments.couldNotPrepare(file.name))
  if (encoded.size > MAX_ATTACHMENT_BYTES)
    throw new Error(
      copy.panels.agentChat.imageAttachments.stillOverAfterResizing(
        file.name,
        formatAttachmentBytes(MAX_ATTACHMENT_BYTES),
      ),
    )
  return encoded
}

// Read one picked/pasted/dropped file into a send-ready attachment, resampling
// it when it is larger than a vision model can use or than the IPC boundary
// accepts. Rejects with a message the composer shows verbatim — never a silent
// truncation or a half-sized image passed off as the original.
//
// Exported so the canvas/FileReader path can be exercised: the unit test
// stands in the image, the canvas's encoder and the FileReader.
export async function readImageAttachment(file: File, id: string): Promise<ConversationImageAttachment> {
  // Decoded from the file itself rather than from a data URL of it: a
  // screenshot is several megabytes, and base64-encoding all of it on the
  // renderer's thread only to measure it and draw it smaller froze the
  // composer for as long as that took.
  const source = URL.createObjectURL(file)
  try {
    const image = await loadImageElement(source)
    const target = scaledImageDimensions(image.naturalWidth, image.naturalHeight)
    // An image that already fits both budgets ships byte-for-byte — notably an
    // animated GIF, which a canvas round-trip would flatten to one frame.
    const fits =
      file.size <= MAX_ATTACHMENT_BYTES && target.width === image.naturalWidth && target.height === image.naturalHeight
    const payload = splitImageDataUrl(await readFileAsDataUrl(fits ? file : await resampled(image, target, file)))
    if (!payload) throw new Error(copy.panels.agentChat.imageAttachments.couldNotRead(file.name))
    return {
      id,
      ...payload,
      ...(file.name ? { name: file.name } : {}),
      byteLength: base64ByteLength(payload.dataBase64),
    }
  } finally {
    URL.revokeObjectURL(source)
  }
}

/**
 * A copy of the picture at `src` with a ring at each spot that was commented
 * on, scaled down as any picture that is attached is. The picture itself is
 * only read. Rejects when it cannot be read or does not fit.
 */
export async function readRingedPicture(
  src: string,
  picture: Pick<CommentedPicture, 'imageName' | 'rings'>,
  id: string,
): Promise<ConversationImageAttachment> {
  const image = await loadImageElement(src)
  const size = scaledImageDimensions(image.naturalWidth, image.naturalHeight)
  const name = picture.imageName
  if (!size.width || !size.height) throw new Error(copy.panels.agentChat.imageAttachments.couldNotRead(name))
  const type = /^data:image\/jpe?g[;,]/iu.test(src) ? 'image/jpeg' : 'image/png'
  const blob = await resampled(image, size, { type, name }, (context) => drawRings(context, size, picture.rings))
  const payload = splitImageDataUrl(await readFileAsDataUrl(blob))
  if (!payload) throw new Error(copy.panels.agentChat.imageAttachments.couldNotRead(name))
  return { id, ...payload, name, byteLength: base64ByteLength(payload.dataBase64) }
}
