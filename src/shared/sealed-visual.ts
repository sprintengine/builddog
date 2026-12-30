// A ```visual block that carries its own <script> runs in a sealed frame
// (`components/ui/SealedVisualFrame.tsx`): scripts on, an opaque origin, no
// network. Its document is loaded from a `data:` address that starts with this
// prefix, so main can tell the frame apart from every other frame in a window
// and refuse to let it navigate anywhere (`privileged-window-navigation.ts`).
// A page that forges the prefix only seals itself.
export const SEALED_VISUAL_URL_PREFIX = 'data:text/html;charset=utf-8;builddog-visual=sealed,'

/** The `channel` every message between a sealed visual and the app carries. */
export const SEALED_VISUAL_CHANNEL = 'builddog-visual'

/**
 * What a right-click in a visual's page leaves to the menu that is there
 * already: links and pictures, which it copies, and fields, which it pastes in.
 */
// not-copy: a CSS selector that code matches elements against.
export const KEEPS_ITS_MENU = 'a, img, image, input, textarea, select, [contenteditable]'

/** Whether a frame's address is a sealed visual's. */
export function isSealedVisualUrl(url: string | undefined | null): boolean {
  return typeof url === 'string' && url.startsWith(SEALED_VISUAL_URL_PREFIX)
}
