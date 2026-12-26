import { copy } from './copy'

/**
 * A browser's name from its user agent, which the person can change. The
 * pairing page fills its field with it, and the server uses it for a browser
 * that gave no name.
 */
export function browserNameFromUserAgent(userAgent: string | null | undefined): string {
  const agent = userAgent ?? ''
  // Phone builds name themselves apart from the desktop token (`EdgA/`,
  // `EdgiOS/`, `FxiOS/`, `CriOS/`, `OPiOS/`) and still carry Chrome's or
  // Safari's, so each is checked before the engine it reports alongside.
  // not-copy: A lookup table of browser product names; the word for any other browser comes from the catalogue.
  const browser = /Edg(?:e|A|iOS)?\//u.test(agent)
    ? 'Edge'
    : /OPR\/|OPiOS\//u.test(agent)
      ? 'Opera'
      : /Firefox\/|FxiOS\//u.test(agent)
        ? 'Firefox'
        : /Chrome\/|CriOS\//u.test(agent)
          ? 'Chrome'
          : /Safari\//u.test(agent)
            ? 'Safari'
            : copy.server.web.webSessions.browser
  // not-copy: A lookup table of operating system product names.
  const os = /iPhone|iPad/u.test(agent)
    ? 'iOS'
    : /Android/u.test(agent)
      ? 'Android'
      : /Mac OS X|Macintosh/u.test(agent)
        ? 'macOS'
        : /Windows/u.test(agent)
          ? 'Windows'
          : /Linux/u.test(agent)
            ? 'Linux'
            : null
  return os ? copy.server.web.webSessions.browserOn(browser, os) : browser
}
