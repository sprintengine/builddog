import { copy } from '../../../shared/copy'
import { errorMessage } from '../../../shared/errors'
import { publishDiagnostic } from './diagnostics'

// What a failure says to a person. The things that fail under a setting are
// commands, sockets and web requests, and what they raise is written for a
// programmer: `net::ERR_NAME_NOT_RESOLVED`, `spawn ssh ENOENT`. One table turns
// them into a reason and a next step. The raw words are never dropped: they come
// back as `detail`, for Details and Copy error, and go to the log.

const words = copy.utils.plainError

export type PlainError = {
  /** One or two plain sentences. */
  text: string
  /** The raw words, when `text` does not already say them. */
  detail?: string
}

// How a failed launch names its program: Node, zsh, bash, and sh, which leaves
// out "command", so its line has to open on the shell ("image foo:latest: not
// found" names no program).
const LAUNCHES = [
  /\bspawn (.+?) ENOENT\b/u,
  /\bcommand not found: (\S+)/u,
  /([\w./-]+): command not found\b/u,
  /^(?:\/\S+\/)?(?:da|a)?sh: (?:(?:line )?\d+: )?([\w./-]+): not found\b/mu,
]

/** The program a failed launch names: `spawn /usr/bin/ssh ENOENT` is ssh. */
const missingProgram = (raw: string): string | null => {
  for (const launch of LAUNCHES) {
    const path = launch.exec(raw)?.[1]
    if (path) return path.split(/[\\/]/u).pop() ?? null
  }
  return null
}

// First match wins, so the particular comes before the general.
const REASONS: ReadonlyArray<readonly [RegExp, string]> = [
  [
    /ERR_CERT_|ERR_SSL_|CERT_HAS_EXPIRED|SELF_SIGNED_CERT|UNABLE_TO_(VERIFY|GET_ISSUER)|DEPTH_ZERO|certificate/iu,
    words.certificate,
  ],
  [/ERR_NAME_NOT_RESOLVED|ENOTFOUND|EAI_AGAIN|could not resolve host/iu, words.notFoundOnline],
  [/ERR_INTERNET_DISCONNECTED|ERR_NETWORK_CHANGED|ENETUNREACH|ENETDOWN/u, words.offline],
  [/ERR_ADDRESS_UNREACHABLE|EHOSTUNREACH|EHOSTDOWN|no route to host/iu, words.unreachable],
  [/ERR_CONNECTION_REFUSED|ECONNREFUSED|connection refused/iu, words.refused],
  [/ERR_(CONNECTION_)?TIMED_OUT|ETIMEDOUT|ESOCKETTIMEDOUT|\btimed out\b|\btimeout\b/iu, words.tookTooLong],
  [/ERR_CONNECTION_(RESET|CLOSED)|ERR_EMPTY_RESPONSE|ECONNRESET|EPIPE|socket hang up/iu, words.dropped],
  [/\bfailed to fetch\b|\bfetch failed\b|net::ERR_/iu, words.offline],
  [/permission denied \(publickey|authentication failed|\bunauthorized\b|\b401\b/iu, words.signIn],
  [/\b(EACCES|EPERM)\b/u, words.notAllowed],
  [/\bENOSPC\b/u, words.diskFull],
  [/\bEADDRINUSE\b/u, words.portTaken],
  [/\b(ENOENT|ENOTDIR)\b/u, words.missingFile],
  [/\b(EBUSY|ETXTBSY)\b/u, words.inUse],
]

// Written for a person already: starts like a sentence, and holds no code,
// path, stack or JSON. Our own refusals read this way and are shown as they are.
const readsAsWords = (text: string): boolean =>
  text.length <= 280 && /^[\p{Lu}“"]\S*\s+\S/u.test(text) && holdsNoCode(text)

// A sentence of ours that opens on a name: "build-box doesn’t share its chats yet."
const readsAsNamedSentence = (text: string): boolean =>
  text.length <= 280 && /^[\p{Ll}\d][^:]*[.!?]$/u.test(text) && holdsNoCode(text)

const holdsNoCode = (text: string): boolean =>
  !/\n|[{}<>]|=>|::|\b[A-Z]+_[A-Z_]+\b|\bE[A-Z]{4,}\b|\bis not (a function|defined|iterable)\b|\bof (undefined|null)\b/u.test(
    text,
  )

/** The reason behind a failure, in plain words, with the raw ones kept beside it. */
export function plainError(error: unknown): PlainError {
  const raw = errorMessage(error)
    .replace(/^Error invoking remote method '[^']*': /u, '')
    .replace(/^(?:Error|TypeError|RpcError): /u, '')
    .trim()
  if (!raw || raw === 'undefined' || raw === 'null' || raw === '[object Object]') return { text: words.unknown }
  const program = missingProgram(raw)
  if (program) return { text: words.missingProgram(program), detail: raw }
  // A sentence of ours may say "timed out" or name a certificate, and says it better than the table.
  if (readsAsWords(raw)) return { text: raw }
  const known = REASONS.find(([pattern]) => pattern.test(raw))
  if (!known && readsAsNamedSentence(raw)) return { text: raw }
  return { text: known?.[1] ?? words.unknown, detail: raw }
}

/** Keep a failure's words where they can be found after its toast is gone: Settings ▸ Advanced ▸ Log. */
export function logFailure(title: string, failure: PlainError): void {
  void publishDiagnostic(
    {
      level: 'error',
      source: 'settings',
      title,
      message: failure.text,
      ...(failure.detail ? { details: failure.detail } : {}),
    },
    { told: true },
  )
}
