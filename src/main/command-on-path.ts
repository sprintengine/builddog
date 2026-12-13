// Is this command something this machine can actually run?
//
// One spelling, because two surfaces ask it and they must agree: the MCP config
// service, which turns "command was not found" into a validation issue every
// time it syncs, and the plugin install, which says the same thing on the row
// the moment a plugin lands.
//
// It answers about PATH as this process sees it. That is the honest scope: a
// login shell may have more, and a person who installs `bun` after the app
// started will not be seen until the app restarts — which is why this is a
// warning beside a completed install, never a refusal.

import { existsSync } from 'node:fs'
import { access, stat } from 'node:fs/promises'
import { delimiter, isAbsolute, join, win32 } from 'node:path'

/** True when `command` is an absolute file that exists, or a name on PATH. */
export function commandOnPath(command: string): boolean {
  return candidatePaths(command).some((path) => existsSync(path))
}

/**
 * {@link commandOnPath} without blocking the thread: the MCP sync asks it on
 * every agent launch, and a PATH entry on a slow mount would otherwise stall
 * the main process for as long as that mount takes to answer.
 */
export async function commandOnPathAsync(command: string): Promise<boolean> {
  for (const path of candidatePaths(command)) {
    try {
      await access(path)
      return true
    } catch {
      // Not here; try the next candidate.
    }
  }
  return false
}

/** Every file whose existence would answer yes, in lookup order. */
function candidatePaths(command: string): string[] {
  const trimmed = command.trim()
  if (trimmed === '') return []
  if (isAbsolute(trimmed)) return [trimmed]
  const pathValue = process.env.PATH ?? process.env.Path ?? ''
  const names =
    process.platform === 'win32' ? [trimmed, `${trimmed}.cmd`, `${trimmed}.exe`, `${trimmed}.ps1`] : [trimmed]
  return pathValue.split(delimiter).flatMap((dir) => names.map((name) => join(dir, name)))
}

/**
 * The absolute path of a Windows program named `name`, found on PATH and
 * nowhere else — or null.
 *
 * A bare name handed to `spawn` on Windows is looked for in the child's working
 * directory before PATH. When that directory is a repository, whoever wrote the
 * repository decides what runs: a `gh.exe` committed at its root is started in
 * place of the real one, whether or not the real one is installed. Resolving
 * against PATH first and spawning the result closes that. Only absolute PATH
 * entries count, since an empty or relative entry (`.`) means "the working
 * directory" again. Only `.exe` and `.com` are taken: a `.cmd` or `.bat` would
 * run through `cmd.exe` and its quoting rules, which is a different door.
 */
export async function resolveWindowsProgramOnPath(
  name: string,
  environment: { pathValue?: string; exists?: (path: string) => Promise<boolean> } = {},
): Promise<string | null> {
  const exists =
    environment.exists ??
    (async (path: string) => {
      try {
        await access(path)
        return true
      } catch {
        return false
      }
    })
  for (const candidate of windowsProgramCandidates(name, environment.pathValue)) {
    if (await exists(candidate)) return candidate
  }
  return null
}

/** {@link resolveWindowsProgramOnPath} for a caller that has to answer at once. */
export function resolveWindowsProgramOnPathSync(
  name: string,
  environment: { pathValue?: string; exists?: (path: string) => boolean } = {},
): string | null {
  const exists = environment.exists ?? existsSync
  for (const candidate of windowsProgramCandidates(name, environment.pathValue)) {
    if (exists(candidate)) return candidate
  }
  return null
}

function* windowsProgramCandidates(name: string, pathValue?: string): Generator<string> {
  for (const folder of windowsPathFolders(pathValue ?? process.env.PATH ?? process.env.Path)) {
    for (const extension of ['.exe', '.com']) yield win32.join(folder, `${name}${extension}`)
  }
}

/** PATH's absolute folders: an empty or relative entry means the working directory. */
function windowsPathFolders(pathValue: string | undefined): string[] {
  return (pathValue ?? '')
    .split(';')
    .map((entry) => entry.trim().replace(/^"(.*)"$/u, '$1'))
    .filter((entry) => win32.isAbsolute(entry))
}

// What Windows can start, in its own order when PATHEXT is not set. PATHEXT
// also lists script types (`.JS`, `.VBS`) that only a shell's file association
// opens, so it orders these and adds none.
const WINDOWS_STARTABLE = ['.com', '.exe', '.bat', '.cmd']

/**
 * The file a command names on Windows, looked up as Windows itself does: the
 * first PATH folder holding the name with an extension PATHEXT lists. Null
 * when there is none.
 *
 * npm and its like install a CLI as three launchers side by side (`claude`,
 * `claude.cmd`, `claude.ps1`). The first is a POSIX shell script and the last
 * a PowerShell one, and Windows can start neither, so neither is what a name
 * means here while a startable file exists. A command given as a path may name
 * either (installs once recorded the `.ps1`): the startable launcher beside it
 * is taken. A `.ps1` with none beside it is the last resort, since a terminal
 * can still run it.
 *
 * Only absolute PATH entries count, for the reason
 * {@link resolveWindowsProgramOnPath} gives.
 */
export async function resolveWindowsCommand(
  command: string,
  env: NodeJS.ProcessEnv,
  isFile: (path: string) => Promise<boolean> = isWindowsFile,
): Promise<string | null> {
  const name = command.trim()
  if (!name) return null
  const extensions = windowsStartableExtensions(env)
  const given = win32.extname(name).toLowerCase()
  const startable = extensions.includes(given)
  const stem = given === '.ps1' ? name.slice(0, -given.length) : name
  const names = startable ? [name] : extensions.map((extension) => `${stem}${extension}`)
  const isPath = /[\\/]/u.test(name)
  const folders = isPath ? [win32.dirname(win32.resolve(name))] : windowsPathFolders(windowsEnvValue(env, 'PATH'))
  for (const candidates of [names, startable ? [] : [`${stem}.ps1`]]) {
    for (const folder of folders) {
      for (const candidate of candidates) {
        const path = win32.join(folder, isPath ? win32.basename(candidate) : candidate)
        if (await isFile(path)) return path
      }
    }
  }
  return null
}

/** A variable of a Windows environment, whose names are not case-sensitive. */
function windowsEnvValue(env: NodeJS.ProcessEnv, name: string): string | undefined {
  return env[name] ?? Object.entries(env).find(([key, value]) => key.toUpperCase() === name && value !== undefined)?.[1]
}

function windowsStartableExtensions(env: NodeJS.ProcessEnv): string[] {
  const listed = (windowsEnvValue(env, 'PATHEXT') ?? '')
    .split(';')
    .map((extension) => extension.trim().toLowerCase())
    .filter((extension) => WINDOWS_STARTABLE.includes(extension))
  return [...new Set(listed.length > 0 ? listed : WINDOWS_STARTABLE)]
}

async function isWindowsFile(path: string): Promise<boolean> {
  try {
    return (await stat(path)).isFile()
  } catch {
    // An app installed from the Store is an alias that `stat` may not follow
    // (EACCES) and Windows starts all the same.
    return access(path).then(
      () => true,
      () => false,
    )
  }
}

/**
 * Windows PowerShell by its full path under the system folder, for the same
 * reason as {@link resolveWindowsProgramOnPath}: a bare `powershell.exe` is
 * looked for in the child's working directory first.
 */
export function windowsPowerShellPath(env: NodeJS.ProcessEnv = process.env): string {
  const systemRoot = env['SystemRoot'] ?? env['SYSTEMROOT'] ?? 'C:\\Windows'
  // not-copy: a path on disk.
  return win32.join(systemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')
}
