import { useMemo, useState, type CSSProperties, type SyntheticEvent } from 'react'
import { imageDimensions, type ImageDimensions } from '../../../../../shared/image-dimensions'
import { thumbnailSize, type ThumbnailBox } from '../../../../../shared/thumbnail-size'

// The size of a picture in a message, known before the browser has decoded it.
// A transcript row that grew once its picture was in would move the words that
// a person is reading, so the size is read from the picture's own header.

const bytesOf = (base64: string): Uint8Array => Uint8Array.from(atob(base64), (char) => char.charCodeAt(0))

/** The size that a picture's header declares, or null where it cannot be read. */
export function base64Dimensions(base64: string): ImageDimensions | null {
  try {
    // Most headers are in the first bytes. A photo can hold its camera's notes and a colour profile before its size.
    return imageDimensions(bytesOf(base64.slice(0, 64))) ?? imageDimensions(bytesOf(base64.slice(0, 128 * 1024)))
  } catch {
    return null
  }
}

/** The same, of a picture in a `data:` URL. One on the web has none until it has loaded. */
function dataUrlDimensions(src: string): ImageDimensions | null {
  return src.startsWith('data:') ? base64Dimensions(src.slice(src.indexOf(',') + 1)) : null
}

/** The style of a thumbnail's frame. In a column narrower than the picture it shrinks and keeps its proportions. */
export function thumbnailStyle(natural: ImageDimensions | null, box: ThumbnailBox): CSSProperties {
  const { width, height } = thumbnailSize(natural, box)
  return { width, maxWidth: '100%', aspectRatio: `${width} / ${height}` }
}

// How big each picture turned out to be. A transcript's rows mount and unmount
// as it scrolls, and one that comes back holds the right room at once, even
// while its bytes are read again.
const knownSizes = new Map<string, ImageDimensions>()

/** The frame that a picture waits in: its own where it was drawn before, else the whole box. */
export function pictureRoom(id: string, box: ThumbnailBox): CSSProperties {
  return thumbnailStyle(knownSizes.get(id) ?? null, box)
}

/**
 * The frame of a picture drawn in `box`, or none where the caller sizes it. The
 * browser's word on the size wins once it has one: a photo's header does not
 * say that the photo is turned on its side. `id` names the picture, so that its
 * size is known the next time it is drawn.
 */
export function usePictureFrame(
  src: string,
  box: ThumbnailBox | undefined,
  id?: string,
): { style?: CSSProperties; onLoad?: (event: SyntheticEvent<HTMLImageElement>) => void } {
  const declared = useMemo(() => (box ? dataUrlDimensions(src) : null), [box, src])
  const [decoded, setDecoded] = useState<{ src: string; size: ImageDimensions } | null>(null)
  if (!box) return {}
  const size = decoded?.src === src ? decoded.size : ((id ? knownSizes.get(id) : null) ?? declared)
  return {
    style: thumbnailStyle(size, box),
    onLoad: ({ currentTarget: { naturalWidth: width, naturalHeight: height } }) => {
      if (!width || !height) return
      if (id) knownSizes.set(id, { width, height })
      if (width !== size?.width || height !== size.height) setDecoded({ src, size: { width, height } })
    },
  }
}
