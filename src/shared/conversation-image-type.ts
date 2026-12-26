// What kind of picture some bytes are, by the bytes themselves. A name or a
// declared type can be wrong (a screenshot tool saves WebP as `.png`, a browser
// guesses a type from the name), and a model's API refuses a picture whose
// type does not match its contents.

import { imageHeaderKind } from './image-dimensions'

export type ConversationImageMediaType = 'image/png' | 'image/jpeg' | 'image/webp' | 'image/gif'

/** Bytes enough to tell the four formats apart. */
export const IMAGE_SNIFF_BYTES = 12

/**
 * What the first bytes of a file say it is, among the four formats that a chat
 * takes and shows; null for anything else: an SVG (a document, and a script
 * host), a BMP, a text file wearing `.png`.
 */
export function sniffConversationImage(head: Uint8Array): ConversationImageMediaType | null {
  switch (imageHeaderKind(head)) {
    case 'png':
      return 'image/png'
    case 'jpeg':
      return 'image/jpeg'
    case 'webp':
      return 'image/webp'
    case 'gif':
      return 'image/gif'
    default:
      return null
  }
}
