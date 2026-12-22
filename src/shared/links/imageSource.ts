import { namesNetworkLocation } from '../network-paths'

export type ImageSource = { kind: 'web'; url: string } | { kind: 'data'; url: string } | { kind: 'path'; path: string }

const DATA_IMAGE = /^data:image\/[a-z0-9.+-]+;base64,[a-z0-9+/=\s]+$/iu

// The image formats that a chat's server hands back as a data URL (filesystem-image.ts).
const PREVIEWABLE_IMAGE = /\.(apng|avif|bmp|gif|ico|jpe?g|png|svg|webp)$/iu
export function isPreviewableImagePath(path: string): boolean {
  return PREVIEWABLE_IMAGE.test(path.trim())
}

// What an image in a reply points at. A web or data URL is shown as it is; a
// `file:` URL or a path is a file on the agent's disk and is read by its machine.
// Any other scheme, a path that is not a picture, and a file on another
// machine (a UNC path, a `file:` URL with a host) is stated by its alt text.
export function conversationImageSource(src: string): ImageSource | null {
  const value = src.trim()
  if (/^https?:\/\//iu.test(value)) return { kind: 'web', url: value }
  if (DATA_IMAGE.test(value)) return { kind: 'data', url: value }
  if (namesNetworkLocation(value)) return null
  let path = value
  if (/^file:/iu.test(value)) {
    try {
      path = decodeURIComponent(new URL(value).pathname).replace(/^\/([a-z]:\/)/iu, '$1')
    } catch {
      return null
    }
  } else if (/^[a-z][a-z0-9+.-]*:/iu.test(value) && !/^[a-z]:[\\/]/iu.test(value)) {
    return null
  } else {
    // A markdown destination escapes its spaces (`My%20Shot.png`); the file does not.
    try {
      path = decodeURIComponent(value)
    } catch {
      path = value
    }
  }
  return isPreviewableImagePath(path) && !namesNetworkLocation(path) ? { kind: 'path', path } : null
}
