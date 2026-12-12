// Which files an agent may put in front of the person, and how its spelling of
// a path becomes one this machine can open.
//
// Decided on the file's REAL path (symlinks resolved), because the
// containment helpers in `path-containment.ts` deliberately compare the path a
// caller handed over rather than the inode it lands on — and a symlink in the
// repository pointing at `~/.ssh/id_ed25519` is exactly the case this has to
// see through.
//
// An agent on this machine may open any file that is not in the never-shown
// set below, inside the workspace or not, and nobody is asked first. The agent
// runs as the person and can read the file already, so a question would guard
// nothing; the files that do need guarding are refused outright instead.
//
// The never-shown set, whoever asks: credentials (`~/.ssh`, `~/.aws`,
// `~/.gnupg`, `~/.config/gh` and its Windows home, `~/.netrc`,
// `~/.git-credentials`, `~/.kube`, `~/.docker`, keychains) and the app's own
// user-data folder. Reading them is not the danger, since the agent can read
// them already. Putting one on screen, where it can be screenshotted or
// shared, is.
//
// A paired remote device gets less: only a file inside the workspace folder,
// the agent's working directory, its worktree, or any worktree of that
// repository. It is a different machine asking, and it does not run as the
// person here. Nor is it shown a file with a second name (a hard link): that
// name can be anywhere on the same disk, so the workspace's file may really be
// one of the person's files elsewhere, and no real path can tell.
//
// WSL: an agent in a distribution speaks Linux paths. A relative path is joined
// onto its working directory in LINUX form first (joining `src/a.ts` onto a
// `\\wsl.localhost\…` cwd with Windows rules would be right by luck), then the
// whole thing is converted with `wslToWindowsPath`. The result carries both
// spellings: `path` for this machine, `displayPath` for the agent.

import { posix, resolve as resolveNative, isAbsolute as isAbsoluteNative } from 'node:path'

import { comparablePath, isWindowsPath, toWslPath, wslToWindowsPath } from '../../shared/host-paths'
import type { EditorRevealReason } from '../../shared/editor-reveal'
import { copy } from '../../shared/copy'

/** The file-system reads the policy needs, injected so the rules are testable. */
export type PathPolicyFs = {
  realpath(path: string): Promise<string>
  stat(path: string): Promise<{ isFile(): boolean; size: number; nlink?: number }>
  readFile(path: string): Promise<Buffer>
}

/** Where the agent is, as far as resolving its paths goes. */
export type AgentPathContext = {
  /** The directory a relative path is relative to, in this machine's spelling. Null: none known. */
  cwd: string | null
  /** Present when the agent runs inside a WSL distribution. */
  wsl: { distro: string | null } | null
  homeDir: string
}

export type ResolvedAgentPath = { path: string; displayPath: string }

/**
 * An agent's path in this machine's spelling.
 *
 * `~/` is expanded against this machine's home — except under WSL, where the
 * Linux home is not known here and a guess would open the wrong file.
 */
export function resolveAgentPath(
  raw: string,
  context: AgentPathContext,
): { ok: true; value: ResolvedAgentPath } | { ok: false; message: string } {
  const input = raw.trim()
  if (context.wsl) {
    if (isWindowsPath(input)) return { ok: true, value: { path: input, displayPath: input } }
    if (input === '~' || input.startsWith('~/')) {
      return { ok: false, message: copy.main.editorReveal.pathPolicy.giveTheAbsoluteLinuxPath(input) }
    }
    let linux = input.replace(/\\/g, '/')
    if (!linux.startsWith('/')) {
      if (!context.cwd)
        return { ok: false, message: copy.main.editorReveal.pathPolicy.isRelativeAndThisConnection(input) }
      linux = posix.join(toWslPath(context.cwd), linux)
    }
    linux = posix.normalize(linux)
    const host = wslToWindowsPath(linux, { distro: context.wsl.distro ?? undefined })
    if (host === linux && !linux.startsWith('/mnt/')) {
      // Without the distribution there is no Windows spelling for a path
      // inside it, and opening `/home/…` on Windows opens nothing.
      return { ok: false, message: copy.main.editorReveal.pathPolicy.theWSLDistributionThisAgent(input) }
    }
    return { ok: true, value: { path: host, displayPath: linux } }
  }

  let path = input
  if (path === '~' || path.startsWith('~/') || path.startsWith('~\\')) {
    path = context.homeDir + path.slice(1)
  }
  if (!isAbsoluteNative(path)) {
    if (!context.cwd)
      return { ok: false, message: copy.main.editorReveal.pathPolicy.isRelativeAndThisConnection(input) }
    path = resolveNative(context.cwd, path)
  } else {
    path = resolveNative(path)
  }
  return { ok: true, value: { path, displayPath: path } }
}

export type PathTrust = {
  /** The workspace's folders, already real (symlinks resolved) where they exist. */
  trustedRoots: readonly string[]
  /** A paired remote device: the trusted roots only. */
  remote: boolean
  homeDir: string
  userDataDir: string
}

export type PathClassification =
  | { status: 'opened'; realPath: string; lineCount: number; tier: 'workspace' | 'elsewhere' }
  | { status: 'refused'; reason: EditorRevealReason; message: string }

/** Past this the editor would not open it either (`MAX_TEXT_FILE_READ_BYTES`). */
export const EDITOR_REVEAL_MAX_BYTES = 5 * 1024 * 1024
const BINARY_SNIFF_BYTES = 8_000

/** `child` is `root` or under it, compared the way two spellings of one folder agree. */
export function isInsideComparable(root: string, child: string): boolean {
  const base = comparablePath(root)
  const target = comparablePath(child)
  if (!base) return false
  if (target === base) return true
  return target.startsWith(base.endsWith('/') ? base : `${base}/`)
}

// Credential stores directly under a home directory. Matched on the comparable
// path so a Linux home inside a distribution (`//wsl.localhost/ubuntu/home/dev`)
// and a macOS or Windows home are all caught, not only this machine's own.
const HOME_ANCHOR = String.raw`(?:^|/)(?:home/[^/]+|users/[^/]+|root)/`
const SENSITIVE_UNDER_HOME = new RegExp(
  `${HOME_ANCHOR}(?:\\.ssh|\\.aws|\\.gnupg|\\.config/gh|\\.kube|\\.docker|appdata/roaming/github cli|library/keychains)(?:/|$)`,
  'i',
)
const SENSITIVE_FILE_UNDER_HOME = new RegExp(`${HOME_ANCHOR}(?:\\.netrc|_netrc|\\.git-credentials)$`, 'i')
// not-copy-block: The table holds folder paths that are compared against the path being opened.
const HOME_RELATIVE_SENSITIVE = [
  '.ssh',
  '.aws',
  '.gnupg',
  '.config/gh',
  '.kube',
  '.docker',
  'AppData/Roaming/GitHub CLI',
  'Library/Keychains',
  '.netrc',
  '_netrc',
  '.git-credentials',
]

/** A credential store or the app's own data — never shown, whoever asks. */
export function isSensitivePath(path: string, trust: Pick<PathTrust, 'homeDir' | 'userDataDir'>): boolean {
  const comparable = comparablePath(path)
  if (SENSITIVE_UNDER_HOME.test(comparable) || SENSITIVE_FILE_UNDER_HOME.test(comparable)) return true
  if (/\.keychain(?:-db)?$/i.test(comparable)) return true
  if (trust.userDataDir && isInsideComparable(trust.userDataDir, path)) return true
  if (trust.homeDir) {
    for (const entry of HOME_RELATIVE_SENSITIVE) {
      if (isInsideComparable(`${trust.homeDir.replace(/[\\/]+$/, '')}/${entry}`, path)) return true
    }
  }
  return false
}

function countLines(content: Buffer): number {
  if (content.length === 0) return 1
  let lines = 1
  for (const byte of content) if (byte === 0x0a) lines += 1
  // A trailing newline ends the last line rather than starting another.
  return content[content.length - 1] === 0x0a ? lines - 1 : lines
}

function looksBinary(content: Buffer): boolean {
  const sample = content.subarray(0, Math.min(content.length, BINARY_SNIFF_BYTES))
  if (sample.length === 0) return false
  let control = 0
  for (const byte of sample) {
    if (byte === 0) return true
    if (byte < 0x20 && byte !== 0x09 && byte !== 0x0a && byte !== 0x0d && byte !== 0x1b) control += 1
  }
  return control / sample.length > 0.3
}

/**
 * Decide one resolved path. Sensitive paths are refused before the file system
 * is touched and again after the real path is known, so neither a direct
 * spelling nor a symlink reaches one.
 */
const REMOTE_HARD_LINK_REFUSAL: PathClassification = {
  status: 'refused',
  reason: 'outside_workspace',
  message: copy.main.editorReveal.pathPolicy.aPairedDeviceCannotShow,
}

/** Whether a paired device is kept from a file for its second name (a hard link), whatever folder names it. */
export function hasSecondName(stat: { nlink?: number }): boolean {
  return (stat.nlink ?? 1) > 1
}

export async function classifyAgentPath(path: string, trust: PathTrust, fs: PathPolicyFs): Promise<PathClassification> {
  if (isSensitivePath(path, trust)) {
    return {
      status: 'refused',
      reason: 'sensitive_path',
      message: copy.main.editorReveal.pathPolicy.credentialStoresAndAppData,
    }
  }
  let realPath: string
  try {
    realPath = await fs.realpath(path)
  } catch {
    return { status: 'refused', reason: 'not_found', message: copy.main.editorReveal.pathPolicy.noFileAtThatPath }
  }
  if (isSensitivePath(realPath, trust)) {
    return {
      status: 'refused',
      reason: 'sensitive_path',
      message: copy.main.editorReveal.pathPolicy.thatPathLeadsToA,
    }
  }
  let size: number
  try {
    const stat = await fs.stat(realPath)
    if (!stat.isFile())
      return { status: 'refused', reason: 'not_found', message: copy.main.editorReveal.pathPolicy.thatPathIsAFolder }
    if (trust.remote && hasSecondName(stat)) return REMOTE_HARD_LINK_REFUSAL
    size = stat.size
  } catch {
    return { status: 'refused', reason: 'not_found', message: copy.main.editorReveal.pathPolicy.noFileAtThatPath }
  }
  if (size > EDITOR_REVEAL_MAX_BYTES) {
    return { status: 'refused', reason: 'too_large', message: copy.main.editorReveal.pathPolicy.theFileIsLargerThan }
  }

  const insideTrusted = trust.trustedRoots.some((root) => isInsideComparable(root, realPath))
  if (!insideTrusted && trust.remote) {
    return {
      status: 'refused',
      reason: 'outside_workspace',
      message: copy.main.editorReveal.pathPolicy.aPairedDeviceCanOnly,
    }
  }

  let content: Buffer
  try {
    content = await fs.readFile(realPath)
  } catch {
    return { status: 'refused', reason: 'not_found', message: copy.main.editorReveal.pathPolicy.theFileCouldNotBe }
  }
  if (looksBinary(content)) {
    return { status: 'refused', reason: 'binary', message: copy.main.editorReveal.pathPolicy.theFileIsBinaryThe }
  }
  return {
    status: 'opened',
    realPath,
    lineCount: countLines(content),
    tier: insideTrusted ? 'workspace' : 'elsewhere',
  }
}

/**
 * The name the person and the agent use: relative to the workspace folder when
 * it is inside it, otherwise the agent's own spelling.
 */
export function displayPathFor(resolved: ResolvedAgentPath, workspaceRoot: string | null): string {
  if (workspaceRoot && isInsideComparable(workspaceRoot, resolved.path)) {
    const base = comparablePath(workspaceRoot)
    const target = comparablePath(resolved.path)
    const relative = target.slice(base.length).replace(/^\/+/, '')
    if (relative) {
      // `comparablePath` lower-cases a drive path; take the same span of the
      // original so the name keeps the file's own casing.
      const original = resolved.path.replace(/\\/g, '/')
      return original.slice(original.length - relative.length)
    }
  }
  return resolved.displayPath
}
