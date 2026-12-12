import { randomUUID } from 'node:crypto'
import { open } from 'node:fs/promises'
import { basename, isAbsolute } from 'node:path'

import type { ConversationImageAttachment } from '../../../packages/conversation-timeline/src/attachments'
import { MAX_ATTACHMENT_BYTES, MAX_ATTACHMENTS_PER_TURN } from '../../shared/conversation-attachments'
import { copy } from '../../shared/copy'
import { sniffConversationImage } from './tailnet/tailnet-conversation-images'

// The pictures an agent sends with a message, through `conversation.send` and
// `conversation.create`. The agent names image files on this machine by their
// paths, the way it already names any file, and this machine reads them. The
// bytes then go where the chat lives by the route a person's pictures take: the
// host's own uploads for a chat here, and the `uploads.*` methods on the
// machine that holds a chat elsewhere. A path is asked for rather than the
// bytes because an agent would have to write every byte of a picture as text
// in its call, which costs far more than the picture is worth.

export type ReadImages = { ok: true; images: ConversationImageAttachment[] } | { ok: false; message: string }

/** The pictures `images` names, read from this machine's disk; refused in words for anything that is not one. */
export async function readImages(value: unknown): Promise<ReadImages> {
  const words = copy.main.automation.conversationImages
  if (
    !Array.isArray(value) ||
    value.length > MAX_ATTACHMENTS_PER_TURN ||
    !value.every((path) => typeof path === 'string' && isAbsolute(path))
  )
    return { ok: false, message: words.imagesMustBeAList(MAX_ATTACHMENTS_PER_TURN) }
  const images: ConversationImageAttachment[] = []
  for (const path of value as string[]) {
    const read = await readImage(path)
    if (!read.ok) return read
    images.push(read.image)
  }
  return { ok: true, images }
}

async function readImage(
  path: string,
): Promise<{ ok: true; image: ConversationImageAttachment } | { ok: false; message: string }> {
  const words = copy.main.automation.conversationImages
  const file = await open(path, 'r').catch(() => null)
  if (!file) return { ok: false, message: words.couldNotReadImage(path) }
  try {
    const stats = await file.stat()
    if (!stats.isFile()) return { ok: false, message: words.couldNotReadImage(path) }
    if (stats.size > MAX_ATTACHMENT_BYTES)
      return { ok: false, message: words.imageTooLarge(path, MAX_ATTACHMENT_BYTES / (1024 * 1024)) }
    const bytes = await file.readFile()
    const mediaType = sniffConversationImage(bytes.subarray(0, 12))
    if (!mediaType) return { ok: false, message: words.notAPicture(path) }
    return {
      ok: true,
      image: {
        id: randomUUID(),
        mediaType,
        dataBase64: bytes.toString('base64'),
        name: basename(path),
        byteLength: bytes.length,
      },
    }
  } catch {
    return { ok: false, message: words.couldNotReadImage(path) }
  } finally {
    await file.close().catch(() => undefined)
  }
}
