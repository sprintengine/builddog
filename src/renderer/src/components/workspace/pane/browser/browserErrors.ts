import type { BrowserLoadError } from '../../../../../../shared/browser'
import { copy } from '../../../../../../shared/copy'

// One friendly line per Chromium net error the pane is likely to meet; the raw
// ERR_* name stays on the page beneath it. Anything not listed keeps the
// description Chromium sent.

const words = copy.workspace.pane.browser.browserErrors

const FRIENDLY: Record<string, (host: string) => string> = {
  ERR_CONNECTION_REFUSED: words.refusedToConnect,
  ERR_CONNECTION_RESET: words.resetTheConnection,
  ERR_CONNECTION_CLOSED: words.closedTheConnection,
  ERR_CONNECTION_TIMED_OUT: words.tookTooLongToRespond,
  ERR_TIMED_OUT: words.tookTooLongToRespond,
  ERR_NAME_NOT_RESOLVED: words.couldNotBeFound,
  ERR_ADDRESS_UNREACHABLE: words.isUnreachable,
  ERR_INTERNET_DISCONNECTED: words.isUnreachableNoNetwork,
  ERR_CERT_AUTHORITY_INVALID: words.usesACertificateThisAppDoesNotTrust,
  ERR_CERT_COMMON_NAME_INVALID: words.usesACertificateForAnotherHost,
  ERR_CERT_DATE_INVALID: words.usesAnExpiredCertificate,
  ERR_SSL_PROTOCOL_ERROR: words.didNotSpeakHttps,
  ERR_EMPTY_RESPONSE: words.sentAnEmptyResponse,
  ERR_TOO_MANY_REDIRECTS: words.redirectedTooManyTimes,
  ERR_BLOCKED_BY_RESPONSE: words.refusedToBeEmbedded,
  ERR_INVALID_URL: words.isNotAValidAddress,
}

export type BrowserErrorCopy = {
  heading: string
  line: string
  code: string
}

/** The port of an address on this machine, where a refusal means that no server is running. */
function localPortOf(url: string): string | null {
  try {
    const { hostname, port, protocol } = new URL(url)
    if (!/^(?:localhost|.+\.localhost|127(?:\.\d+){3}|0\.0\.0\.0|\[::1\])$/u.test(hostname)) return null
    return port || (protocol === 'https:' ? '443' : '80')
  } catch {
    return null
  }
}

export function describeBrowserError(error: BrowserLoadError): BrowserErrorCopy {
  let host = ''
  try {
    host = new URL(error.url).host
  } catch {
    host = error.url
  }
  const code = error.description || `ERR_${error.code}`
  const friendly = FRIENDLY[code]
  const localPort = code === 'ERR_CONNECTION_REFUSED' ? localPortOf(error.url) : null
  if (localPort) {
    return { heading: words.nothingIsRunningThere(localPort), line: words.startYourServer, code }
  }
  if (code.startsWith('RENDERER_')) {
    return {
      heading: words.thePageStoppedResponding,
      line: words.reloadToStartItAgain,
      code,
    }
  }
  return {
    heading: words.thisSiteCanTBe,
    line: friendly ? friendly(host || words.theServer) : host ? words.didNotLoad(host) : words.thePageDidNotLoad,
    code,
  }
}
