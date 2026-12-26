import type { CliInstallProblem } from '../../packages/studio-protocol/src/public'

// Why an install did not work, read from how its command ended and what it
// printed. A client says it in words (`copy.settings.cliInstall.why`) and uses
// it to choose what it offers first: another try for a network that was down,
// the other installer for one that cannot work here.

// In the order that they are asked. A cause that explains another comes first:
// a proxy's certificate also reads as a failed download, and a folder that
// npm may not write to also reads as a command that failed.
const TELLS: ReadonlyArray<readonly [CliInstallProblem, RegExp]> = [
  ['disk_full', /\bENOSPC\b|no space left on device|not enough (?:free )?(?:disk )?space/i],
  [
    'certificate',
    /curl: \((?:35|51|58|60|77)\)|SELF_SIGNED_CERT|UNABLE_TO_(?:VERIFY|GET)|CERT_(?:HAS_EXPIRED|UNTRUSTED)|certificate (?:problem|verify failed)|SSL\/TLS secure channel/i,
  ],
  [
    'no_connection',
    /curl: \((?:5|6|7|18|28|52|56)\)|\b(?:ENOTFOUND|ECONNREFUSED|ECONNRESET|ETIMEDOUT|EAI_AGAIN|ENETUNREACH|EHOSTUNREACH|ERR_SOCKET_TIMEOUT)\b|could not resolve (?:host|proxy)|network is unreachable|failed to connect|remote name could not be resolved|unable to connect to the remote server/i,
  ],
  ['download_refused', /curl: \(22\)|requested URL returned error|npm (?:ERR!|error) code E(?:4\d\d|5\d\d)\b/i],
  ['no_permission', /\b(?:EACCES|EPERM)\b|permission denied|access (?:is|to the path .*) denied|not writable/i],
  [
    'unsupported',
    /\bEBADPLATFORM\b|unsupported (?:platform|architecture|operating system|os\b)|not supported on (?:this|your)|\bGLIBC(?:XX)?_[\d.]+['’]? not found/i,
  ],
]

/** What an old Node says: npm before it installs, and Node itself when it cannot read the program. */
const OLD_NODE =
  /\bEBADENGINE\b|unsupported engine|requires node(?:\.js)? (?:version )?[>v\d]|SyntaxError: Unexpected token|ERR_UNKNOWN_BUILTIN_MODULE|ERR_REQUIRE_ESM/i

const MISSING_TOOL = /(?:^|\s)[\w./-]+: (?:command )?not found\b|is not recognized as (?:an internal|the name)/im

export function cliInstallProblem(input: {
  /** Everything that the install printed, and the program after it when that did not start. */
  printed: string
  /** The command's exit code. */
  code: number
  timedOut: boolean
  /** The program was found afterwards, but it did not start. */
  doesNotStart: boolean
}): CliInstallProblem {
  const { printed, code, timedOut, doesNotStart } = input
  if (timedOut) return 'timed_out'
  if (doesNotStart) {
    if (OLD_NODE.test(printed)) return 'old_node'
    return TELLS.find(([problem, tell]) => problem === 'unsupported' && tell.test(printed))?.[0] ?? 'does_not_start'
  }
  const told = TELLS.find(([, tell]) => tell.test(printed))?.[0]
  if (told) return told
  if (OLD_NODE.test(printed)) return 'old_node'
  if (code === 127 || MISSING_TOOL.test(printed)) return 'missing_tool'
  return code === 0 ? 'not_found_after' : 'failed'
}

/** An npm that cannot work here, which another npm on this computer could: a folder it may not write to, or an old Node. */
export function npmCannotWorkHere(printed: string): boolean {
  return /\b(?:EACCES|EPERM|EBADENGINE)\b/.test(printed)
}
