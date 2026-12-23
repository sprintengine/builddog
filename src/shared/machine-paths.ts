// How this computer spells a path on another machine (an SSH machine, phase
// 8): `ssh://<saved id>/home/dev/repo`. A workspace on such a machine keeps
// its folder in this spelling, so nothing on this computer can mistake it for
// one of its own paths: a local file API handed one finds nothing, and the
// window's files and git ask that machine's own Studio instead
// (renderer/src/studio/paneStudio.ts). The machine's server is handed the
// plain path, `/home/dev/repo`.
//
// A paired desktop's files are spelled the same way, by the pairing that
// reaches it: `paired://<pairing>/Users/dev/repo`. A Windows desktop's
// `C:\Users\dev\repo` is `paired://<pairing>/C:/Users/dev/repo` here, and a
// network share's `\\server\share` is `paired://<pairing>//server/share`, so
// every path of that desktop reads as one with forward slashes, as the
// window's path helpers expect of a path on another machine. Its own server
// is handed the path as it spells it. A server that the paired desktop carries
// this window to (its WSL distribution, SSH machine or container) is named
// after the pairing: `paired://<pairing>.<environment id>/home/dev/repo`.

const PREFIX = 'ssh://'
const PAIRED_PREFIX = 'paired://'
const ID = /^[A-Za-z0-9_-]{1,64}$/u
// A pairing's id, and the environment id of a server reached through it. Neither has a dot.
const PAIRING = /^[A-Za-z0-9_-]{1,128}(?:\.[A-Za-z0-9_-]{1,128})?$/u
const DRIVE = /^[A-Za-z]:(?:[\\/]|$)/u

/** A path on an SSH machine as this computer spells it. */
export function machinePath(id: string, path: string): string {
  // not-copy: callers pass the id of a saved machine, which already passed this pattern, so only a programming mistake throws this.
  if (!ID.test(id)) throw new Error(`Not a machine id: ${JSON.stringify(id)}`)
  // not-copy: callers pass a path that a machine reported as absolute, so only a programming mistake throws this.
  if (!path.startsWith('/')) throw new Error(`A path on a machine is absolute: ${JSON.stringify(path)}`)
  return `${PREFIX}${id}${path}`
}

/** Whether a path is another machine's as this computer spells it: an SSH machine's or a paired desktop's. */
export function isMachinePath(value: unknown): value is string {
  return typeof value === 'string' && (value.startsWith(PREFIX) || value.startsWith(PAIRED_PREFIX))
}

/** Whether a path is a paired desktop's as this computer spells it. */
export function isPairedPath(value: unknown): value is string {
  return typeof value === 'string' && value.startsWith(PAIRED_PREFIX)
}

/** Whether a path is absolute as a desktop spells it: a Unix path, a Windows drive's, or a network share's. */
export function isDesktopAbsolutePath(path: string): boolean {
  return path.startsWith('/') || DRIVE.test(path) || path.startsWith('\\\\')
}

/** A path on a paired desktop, as that desktop spells it, as this computer spells it. */
export function pairedPath(pairing: string, path: string): string {
  // not-copy: callers pass the id of a pairing, which already passed this pattern, so only a programming mistake throws this.
  if (!PAIRING.test(pairing)) throw new Error(`Not a pairing id: ${JSON.stringify(pairing)}`)
  if (DRIVE.test(path)) return `${PAIRED_PREFIX}${pairing}/${path.replace(/\\/gu, '/')}`
  if (path.startsWith('\\\\')) return `${PAIRED_PREFIX}${pairing}${path.replace(/\\/gu, '/')}`
  // not-copy: callers pass a path that the desktop reported as absolute, so only a programming mistake throws this.
  if (!path.startsWith('/')) throw new Error(`A path on a desktop is absolute: ${JSON.stringify(path)}`)
  return `${PAIRED_PREFIX}${pairing}${path}`
}

/** The pairing and the path as the paired desktop spells it, or null for any other string. */
export function parsePairedPath(value: string): { pairing: string; path: string } | null {
  if (!value.startsWith(PAIRED_PREFIX)) return null
  const rest = value.slice(PAIRED_PREFIX.length)
  const slash = rest.indexOf('/')
  const pairing = slash === -1 ? rest : rest.slice(0, slash)
  if (!PAIRING.test(pairing)) return null
  const spelled = slash === -1 ? '/' : rest.slice(slash)
  // `/C:/Users/dev` is a Windows drive's path, `//server/share` a network share's.
  const drive = spelled.slice(1)
  if (DRIVE.test(drive)) return { pairing, path: (drive.length === 2 ? `${drive}/` : drive).replace(/\//gu, '\\') }
  if (spelled.startsWith('//')) return { pairing, path: spelled.replace(/\//gu, '\\') }
  return { pairing, path: spelled }
}

/** An SSH machine and the plain path a spelled path names, or null for any other string. */
export function parseMachinePath(value: string): { id: string; path: string } | null {
  if (!value.startsWith(PREFIX)) return null
  const rest = value.slice(PREFIX.length)
  const slash = rest.indexOf('/')
  const id = slash === -1 ? rest : rest.slice(0, slash)
  if (!ID.test(id)) return null
  return { id, path: slash === -1 ? '/' : rest.slice(slash) }
}

/** The path as the machine that holds it spells it: what Copy path gives a person to paste there. */
export function plainPathOf(value: string): string {
  return parseMachinePath(value)?.path ?? parsePairedPath(value)?.path ?? value
}
