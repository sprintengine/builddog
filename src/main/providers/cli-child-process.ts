import type { ChildProcess } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { win32 } from 'node:path'
import { resolveWindowsProgramOnPathSync, windowsPowerShellPath } from '../command-on-path'
import { killProcessTree } from '../process-tree-kill'
import { copy } from '../../shared/copy'

type CliSpawnTarget = { file: string; args: string[]; windowsVerbatimArguments?: boolean }

/**
 * How to start a CLI that was found at `command`.
 *
 * On Windows that is often the batch launcher a package manager wrote
 * (`claude.cmd`), which Node cannot spawn. The launcher is read for the
 * program it runs (`launcherProgram`) and that is started directly, with every
 * argument as it was given: no command processor between the app and the CLI
 * to re-read the line, or to be ended in the CLI's place.
 *
 * A batch file that is not such a launcher runs through the command processor
 * (`batchLine`). The command processor cannot start in a UNC folder: given one
 * (a folder inside a distribution, `\\wsl.localhost\Ubuntu\…`, which a chat on
 * This PC may run in) it starts in the Windows folder instead, and so would
 * the CLI, so there the batch file is refused with the way out.
 *
 * A `.ps1` gets here only when nothing else was installed beside it. Windows
 * PowerShell holds a piped stdin until it closes, so such a CLI can answer a
 * `--version` and not a chat.
 *
 * Everything else, and every command on macOS and Linux, is spawned directly.
 */
export function cliSpawnTarget(
  command: string,
  args: string[],
  deps: {
    platform?: NodeJS.Platform
    env?: NodeJS.ProcessEnv
    cwd?: string
    exists?: (path: string) => boolean
    readText?: (path: string) => string | null
  } = {},
): CliSpawnTarget {
  if ((deps.platform ?? process.platform) !== 'win32') return { file: command, args }
  const env = deps.env ?? process.env
  const extension = win32.extname(command).toLowerCase()
  if (extension === '.ps1') return powerShellTarget(command, args, env)
  if (extension !== '.cmd' && extension !== '.bat') return { file: command, args }
  const exists = deps.exists ?? existsSync
  const program = launcherProgram(command, exists, deps.readText ?? readTextOrNull, () =>
    resolveWindowsProgramOnPathSync('node', { pathValue: env.PATH ?? env.Path ?? '', exists }),
  )
  if (program) return { file: program.file, args: [...program.args, ...args] }
  if (deps.cwd && /^[\\/]{2}[^\\/]/u.test(deps.cwd)) {
    throw new Error(copy.main.providers.cliChildProcess.isABatchFileAndWindows(command, deps.cwd))
  }
  return {
    file: env.ComSpec ?? process.env.ComSpec ?? 'cmd.exe',
    args: ['/d', '/s', '/c', `"${batchLine(command, args)}"`],
    windowsVerbatimArguments: true,
  }
}

/**
 * A batch file and its arguments as the command processor reads them, `/s`
 * stripping only the quotes put around the whole line.
 *
 * An argument is read three times: by the command processor, by the batch file
 * when it hands `%*` on, and by the program's own parser. Plain quotes carry
 * everything through all three but a quote, which ends them, and `%`, which
 * names a variable even inside them. An argument with either is written with
 * each character that means something to the command processor escaped twice,
 * once for each of its readings. The others keep plain quotes, which is what a
 * batch file that looks at `%1` itself expects. Nothing carries a line break.
 */
function batchLine(command: string, args: string[]): string {
  return [command, ...args]
    .map((value) => {
      if (/[\r\n\0]/u.test(value))
        throw new Error(copy.main.providers.cliChildProcess.cannotStartSafelyAnArgument(command))
      const quoted = `"${value.replace(/(\\*)"/gu, '$1$1\\"').replace(/(\\+)$/u, '$1$1')}"`
      return /["%]/u.test(value) ? quoted.replace(/[()\][%!^"`<>&|;, *?]/gu, '^^^$&') : quoted
    })
    .join(' ')
}

/**
 * What a package manager's batch launcher runs, as a program and the arguments
 * before the caller's. Read from the launcher rather than guessed from where
 * packages usually live, so it holds for npm, for pnpm, whose packages sit
 * under a hashed folder only the launcher names, and for WinGet's.
 *
 * - A package whose command is an executable: that executable.
 * - One whose command is a script for Node: Node and the script. Node is the
 *   one beside the launcher when there is one, else the first on PATH, as the
 *   launcher itself chooses, by its full path: a bare `node` would be looked
 *   for in the child's working folder first, which is the workspace.
 *
 * Null for any other batch file, one whose target is gone, one that needs a
 * Node there is none of, and one that sets variables its script needs.
 */
export function launcherProgram(
  launcher: string,
  exists: (path: string) => boolean,
  readText: (path: string) => string | null,
  nodeOnPath: () => string | null,
): { file: string; args: string[] } | null {
  const text = readText(launcher)
  if (!text) return null
  const at = (target: string) => win32.join(win32.dirname(launcher), target)
  // Variables beyond the launcher's own: a shebang's `env NAME=…`, or the
  // NODE_PATH pnpm gives every command. An executable has no use for NODE_PATH.
  const sets = [...text.matchAll(/^\s*@?SET\s+"?([^=\s"]+)=/gimu)].map((match) => match[1].toUpperCase())
  const needs = sets.filter((name) => !['PATHEXT', 'DP0', '_PROG'].includes(name))

  // The whole line is the executable: `"%dp0%\…\x.exe"   %*` from npm,
  // `@"%~dp0\..\…\x.exe"  %*` from pnpm, or a full path.
  const executable = /^\s*@?"(?:(?:%dp0%|%~dp0)\\?([^"\r\n%]+\.exe)|([a-z]:\\[^"\r\n%]+\.exe))"\s+%\*\s*$/imu.exec(text)
  if (executable && needs.every((name) => name === 'NODE_PATH')) {
    const path = executable[2] ?? at(executable[1])
    if (exists(path)) return { file: path, args: [] }
  }
  if (needs.length > 0) return null

  // npm 7 and later: `"%_prog%"  "%dp0%\node_modules\…\cli.js" %*`, with
  // `_prog` Node. npm 6: `"%~dp0\node.exe"  "%~dp0\node_modules\…\cli.js" %*`.
  const script =
    (/SET "_prog=node"/iu.test(text) ? /"%_prog%"\s+"%dp0%\\([^"\r\n%]+)"\s+%\*/u.exec(text) : null) ??
    /"%~dp0\\node\.exe"\s+"%~dp0\\([^"\r\n%]+)"\s+%\*/iu.exec(text)
  if (!script || !exists(at(script[1]))) return null
  const beside = at('node.exe')
  const node = exists(beside) ? beside : nodeOnPath()
  return node ? { file: node, args: [at(script[1])] } : null
}

function readTextOrNull(path: string): string | null {
  try {
    return readFileSync(path, 'utf8')
  } catch {
    return null
  }
}

function powerShellTarget(script: string, args: string[], env: NodeJS.ProcessEnv): CliSpawnTarget {
  return {
    file: windowsPowerShellPath(env),
    // not-copy: arguments that PowerShell reads, not words that a person reads.
    args: ['-NoLogo', '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-File', script, ...args],
  }
}

/**
 * Stop an agent CLI child and whatever it started. On Windows the child is
 * usually the shim's wrapper (the command processor or PowerShell) and the
 * agent is its grandchild, so the whole tree is ended at once. Elsewhere the
 * child is asked to exit and is killed if it has not within two seconds.
 */
export function terminateCliChild(
  child: Pick<ChildProcess, 'pid' | 'exitCode' | 'kill'>,
  deps: { platform?: NodeJS.Platform; runTaskkill?: (pid: number) => void } = {},
): void {
  if (child.exitCode !== null) return
  const platform = deps.platform ?? process.platform
  if (platform === 'win32') {
    killProcessTree(child, { platform, runTaskkill: deps.runTaskkill })
    return
  }
  child.kill('SIGTERM')
  const timer = setTimeout(() => {
    if (child.exitCode === null) child.kill('SIGKILL')
  }, 2_000)
  timer.unref()
}
