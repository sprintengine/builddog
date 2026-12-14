import { execFile } from 'node:child_process'
import { promisify } from 'node:util'

import { createDefaultGhRunner } from '../../main/github/gh'
import { resolveWindowsCommand, windowsPowerShellPath } from '../../main/command-on-path'
import { managedToolBinDir } from '../../main/managed-runtime'
import { cliTool, type CliToolCheck, type CliToolId } from '../../shared/cli-tools'

// Whether a command-line tool that an agent offered (`plugin.offer_tool`) is
// installed on this machine, and signed in. The card asks again each time the
// person comes back to the window, so a tool that they installed a moment ago
// in a terminal has to be seen now, not after BuildDog restarts.

const execFileAsync = promisify(execFile)
const CHECK_MS = 15_000

export type CliToolRun = { found: boolean; code: number; output: string }

export type CliToolCheckDeps = {
  /** Runs the tool with these arguments on this machine, as the person's own shell would find it. */
  run(binary: string, args: readonly string[]): Promise<CliToolRun>
}

export async function checkCliTool(
  toolId: CliToolId,
  deps: CliToolCheckDeps = cliToolCheckDeps(),
): Promise<CliToolCheck> {
  const tool = cliTool(toolId)
  const version = await deps.run(tool.binary, ['--version'])
  if (!version.found) return { toolId, installed: false, signedIn: null }
  if (!tool.signIn) return { toolId, installed: true, signedIn: null }
  const status = await deps.run(tool.binary, tool.signIn.checkArgs)
  return { toolId, installed: true, signedIn: status.found && tool.signIn.signedIn(status) }
}

export function cliToolCheckDeps(platform: NodeJS.Platform = process.platform): CliToolCheckDeps {
  return platform === 'win32' ? windowsDeps() : { run: runThroughLoginShell }
}

/**
 * On macOS and Linux, through the runner that finds gh on the person's own
 * shell PATH, which a GUI-launched app does not inherit, and then in the
 * folder where BuildDog keeps the tools that it installed itself. A new
 * runner each time, given the shell by name so that it asks that shell for
 * its PATH now rather than reading the one the app kept: an install may have
 * added a folder to it since.
 */
async function runThroughLoginShell(binary: string, args: readonly string[]): Promise<CliToolRun> {
  const runner = createDefaultGhRunner({
    binary,
    shell: process.env.SHELL,
    toolDirectories: () => [managedToolBinDir()],
  })
  const result = await runner.run([...args], { timeoutMs: CHECK_MS })
  return { found: result.found, code: result.code, output: `${result.stdout}\n${result.stderr}` }
}

/**
 * On Windows, BuildDog's own PATH is the one it started with, so a tool
 * installed since is looked for on the PATH that Windows keeps now. npm puts a
 * tool there as a `.cmd`, which only cmd.exe can start.
 */
function windowsDeps(): CliToolCheckDeps {
  return {
    async run(binary, args) {
      // BuildDog's own tool folder last, as the shared runner looks in it.
      const path = `${await currentWindowsPath()};${managedToolBinDir()}`
      const env = { ...process.env, PATH: path, Path: path }
      const file = await resolveWindowsCommand(binary, env)
      if (!file) return { found: false, code: -1, output: '' }
      const script = /\.(?:cmd|bat)$/iu.test(file)
      try {
        const { stdout, stderr } = script
          ? await execFileAsync('cmd.exe', ['/d', '/s', '/c', `"${[`"${file}"`, ...args].join(' ')}"`], {
              env,
              timeout: CHECK_MS,
              windowsHide: true,
              windowsVerbatimArguments: true,
            })
          : await execFileAsync(file, [...args], { env, timeout: CHECK_MS, windowsHide: true })
        return { found: true, code: 0, output: `${stdout}\n${stderr}` }
      } catch (error) {
        const failed = error as { code?: unknown; stdout?: string; stderr?: string }
        const code = typeof failed.code === 'number' ? failed.code : 1
        return { found: true, code, output: `${failed.stdout ?? ''}\n${failed.stderr ?? ''}` }
      }
    },
  }
}

async function currentWindowsPath(): Promise<string> {
  try {
    const { stdout } = await execFileAsync(
      windowsPowerShellPath(),
      [
        '-NoProfile',
        '-NonInteractive',
        '-Command',
        // not-copy: A PowerShell expression that the shell runs.
        "[Environment]::GetEnvironmentVariable('Path','Machine') + ';' + [Environment]::GetEnvironmentVariable('Path','User')",
      ],
      { timeout: CHECK_MS, windowsHide: true },
    )
    const path = stdout.trim()
    if (path) return path
  } catch {
    // Fall back to the PATH that BuildDog has.
  }
  return process.env.PATH ?? process.env.Path ?? ''
}
