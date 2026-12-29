import type { ImageDimensions } from './image-dimensions'

// How big a picture that a person adds to a message is drawn, on the desktop
// and on the phone. It keeps its own proportions, so that a screenshot can be
// recognised without opening it (owner ruling 2026-12-29).

export type ThumbnailBox = {
  maxWidth: number
  maxHeight: number
  /** No side is shorter than this, so that a thin or tiny picture can still be seen and pressed. */
  minSide: number
}

/** A picture in a message that was sent. */
export const SENT_PICTURE: ThumbnailBox = { maxWidth: 240, maxHeight: 160, minSide: 64 }
/** A picture in the message being written, where the words need the room. */
export const STAGED_PICTURE: ThumbnailBox = { maxWidth: 128, maxHeight: 80, minSide: 48 }

/**
 * The size to draw a picture at: whole inside the box and never past its own
 * pixels, then no side under the shortest. Only a picture that the last rule
 * widens is cropped (drawn as `cover`). The whole box when its size is unknown.
 */
export function thumbnailSize(natural: ImageDimensions | null, box: ThumbnailBox): ImageDimensions {
  if (!natural || !(natural.width > 0) || !(natural.height > 0)) return { width: box.maxWidth, height: box.maxHeight }
  const scale = Math.min(1, box.maxWidth / natural.width, box.maxHeight / natural.height)
  return {
    width: Math.max(box.minSide, Math.round(natural.width * scale)),
    height: Math.max(box.minSide, Math.round(natural.height * scale)),
  }
}
