// What the app's own windows may be granted when a page in them asks.
//
// The handlers stay installed even though the app asks for little: a session
// with no permission request handler grants every request, so dropping them
// would hand the microphone and camera to whatever the window loads.
//
// Three kinds of `media` request come in, told apart by the capture devices
// that they name:
//
// - None at all. That is how `getDisplayMedia` arrives, since Chromium routes
//   it through the permission handler first with an empty `mediaTypes`. The
//   browser pane records a tab that way (`browser/recording-encoder.ts`), and
//   its own display-media handler then grants only the capture that it armed,
//   so this request is answered yes.
// - The microphone alone (`audio`), for dictation in a chat's composer
//   (`agentChat/dictation/`). It is answered yes only for the app's own
//   document in the window's main frame. The operating system still asks the
//   person the first time, and the app's frames that are not the app (an
//   agent's HTML in a sandboxed srcdoc frame, the canvas worker's page) are
//   refused.
// - Anything with the camera (`video`), which is refused from everyone.
//
// The browser pane's pages run in sessions of their own, which refuse the
// microphone for every web page whatever is decided here.
//
// `local-fonts` is answered yes as well, to the request and to the check, but
// only for the app's own document in the window's main frame: it is how
// Settings ▸ Appearance lists the installed font families
// (`window.queryLocalFonts`). Chromium asks the check first and refuses the
// call outright when the answer is no, so granting the request alone would
// not be enough. The session also hosts frames that are not the app, and none
// of them has any business reading the fonts on this computer, so the
// requester is checked rather than the permission alone.
//
// The check for the microphone (`navigator.permissions.query`, and the names
// of the devices that `enumerateDevices` lists) is answered the same way as the
// request, so that the app's page reads one answer from both.

import { isAppDocument } from './privileged-window-navigation'

type PermissionDetails = { mediaTypes?: ReadonlyArray<string> }

/** Who is asking, as Electron describes it to both handlers. */
type PermissionRequester = { requestingUrl?: string; isMainFrame?: boolean }

/** What a permission check names beside who asks: the kind of device, for `media`. */
type PermissionCheckDetails = PermissionRequester & { mediaType?: string }

/**
 * The app's own document in a main frame. Stricter than the navigation guard's
 * `isAppDocument`, which accepts any page on the dev server: here the page
 * must be the app's own path too, so the canvas worker's page on the same
 * origin does not count.
 */
function isAppMainFrame(requester: PermissionRequester | undefined, app: URL): boolean {
  if (requester?.isMainFrame !== true || !requester.requestingUrl) return false
  if (!isAppDocument(requester.requestingUrl, app)) return false
  try {
    return new URL(requester.requestingUrl).pathname === app.pathname
  } catch {
    return false
  }
}

export function allowAppWindowPermissionRequest(
  permission: string,
  details: (PermissionDetails & PermissionRequester) | undefined,
  app: URL,
): boolean {
  if (permission === 'local-fonts') return isAppMainFrame(details, app)
  if (permission !== 'media') return false
  const devices = details?.mediaTypes ?? []
  if (devices.length === 0) return true
  return devices.every((device) => device === 'audio') && isAppMainFrame(details, app)
}

export function allowAppWindowPermissionCheck(
  permission: string,
  details: PermissionCheckDetails | undefined,
  app: URL,
): boolean {
  if (permission === 'local-fonts') return isAppMainFrame(details, app)
  return permission === 'media' && details?.mediaType === 'audio' && isAppMainFrame(details, app)
}
