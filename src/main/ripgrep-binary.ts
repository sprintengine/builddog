import { existsSync } from 'fs'
import { delimiter, isAbsolute } from 'path'
import { errorMessage } from '../shared/errors'
import { copy } from '../shared/copy'
import { resolveWindowsProgramOnPath } from './command-on-path'
import { findExecutable } from './login-shell-path'

// Where the search panels' ripgrep lives, and what to say when it cannot run.
//
// The ripgrep package resolves its binary with `require.resolve`, which in a
// packaged app answers a path INSIDE app.asar
// (`…/resources/app.asar/node_modules/@vscode/ripgrep-win32-x64/bin/rg.exe`).
// Electron's fs can read that path, so it looks present, but no OS can execute
// a file out of an archive: Windows reports `spawn … ENOENT` and macOS throws
// `ENOTDIR` before the child exists. electron-builder puts the real file in
// app.asar.unpacked (`asarUnpack` in package.json names the platform packages
// so that does not rest on its own detection), so the path is rewritten to
// point there. In dev nothing is packed and the path is left alone.
//
// The server tree that a WSL distribution, an SSH machine and a container run
// carries no ripgrep: one for each kind of machine would add about 20 MB to
// every installer. There the machine's own `rg` is used when it has one, and
// without it text search runs on git instead (filesystem-search.ts).

export type RipgrepBinary = { ok: true; path: string } | { ok: false; message: string }

const ASAR_SEGMENT = /([\\/])app\.asar(?=[\\/])/u

/** The same path with its app.asar segment moved to app.asar.unpacked; unchanged outside an archive. */
export function unpackedAsarPath(path: string): string {
  return path.replace(ASAR_SEGMENT, '$1app.asar.unpacked')
}

export async function locateRipgrep(deps: {
  load: () => Promise<{ rgPath: string }>
  exists: (path: string) => boolean
  /** The machine's own ripgrep, for a BuildDog that carries none. */
  installed: () => Promise<string | null>
}): Promise<RipgrepBinary> {
  const carried = await locateCarriedRipgrep(deps)
  if (carried.ok) return carried
  const installed = await deps.installed()
  return installed ? { ok: true, path: installed } : carried
}

async function locateCarriedRipgrep(deps: {
  load: () => Promise<{ rgPath: string }>
  exists: (path: string) => boolean
}): Promise<RipgrepBinary> {
  let rgPath: string
  try {
    ;({ rgPath } = await deps.load())
  } catch (error) {
    // 1.18 throws at import when the platform package (an optional
    // dependency) was not installed for this OS and architecture.
    return {
      ok: false,
      message: copy.main.ripgrepBinary.searchCantRunRipgrepIsnt(process.platform, process.arch, errorMessage(error)),
    }
  }
  const path = unpackedAsarPath(rgPath)
  if (!deps.exists(path)) {
    return { ok: false, message: copy.main.ripgrepBinary.searchCantRunRipgrepIs(path) }
  }
  return { ok: true, path }
}

let located: Promise<RipgrepBinary> | null = null

/**
 * Where a program is on this process's PATH, as an absolute path, or null. A
 * search runs in the person's project, so a bare name is never spawned: Windows
 * would look for it in that folder first.
 */
export function programOnPath(name: string): Promise<string | null> {
  if (process.platform === 'win32') return resolveWindowsProgramOnPath(name)
  return findExecutable(name, (process.env.PATH ?? '').split(delimiter).filter(isAbsolute))
}

/**
 * The packaged or dev ripgrep, or the machine's own, located once per process:
 * an install does not gain or lose its binary while it runs. Loaded lazily, so a missing platform
 * package costs search rather than main's startup.
 */
export function ripgrepBinary(): Promise<RipgrepBinary> {
  located ??= locateRipgrep({
    load: () => import('@vscode/ripgrep'),
    exists: existsSync,
    installed: () => programOnPath('rg'),
  })
  return located
}

/**
 * A binary that exists but will not start (blocked by security software, no
 * execute permission) is no more use than a missing one, and trying it again
 * on every keystroke only fails again: later lookups answer `message`.
 */
export function markRipgrepUnusable(message: string): void {
  located = Promise.resolve({ ok: false, message })
}

// Codes that mean the binary itself cannot be run, as opposed to a passing
// shortage (EAGAIN, EMFILE) that the next query may not hit.
const START_FAILURE_CODES = new Set(['ENOENT', 'ENOTDIR', 'EACCES', 'EPERM', 'UNKNOWN'])

/**
 * A spawn failure in words a person can act on. `spawn C:\…\rg.exe ENOENT` is
 * the raw form, and reads as a bug in their folder rather than in the install.
 * `unusable` says whether the binary should be given up on for this process.
 */
export function describeRipgrepSpawnFailure(
  binaryPath: string,
  error: unknown,
): { message: string; unusable: boolean } {
  const code = (error as NodeJS.ErrnoException | null)?.code
  if (code && START_FAILURE_CODES.has(code)) {
    return { message: copy.main.ripgrepBinary.searchCantRunRipgrepAt(binaryPath, code), unusable: true }
  }
  return { message: errorMessage(error), unusable: false }
}
