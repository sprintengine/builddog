import { CLI_TOOL_IDS, type CliToolId } from '../../packages/studio-protocol/src/public'
import { copy } from './copy'

export { CLI_TOOL_IDS, type CliToolId, type CliToolCheck } from '../../packages/studio-protocol/src/public'

// The command-line tools that an agent may offer the person to install with
// `plugin.offer_tool`. The agent names a tool by its id, and everything that the card
// shows and runs comes from this list, so the person trusts what BuildDog says
// rather than what the agent wrote. The card runs these commands in a terminal
// that the person can see, where an admin prompt, a password or a browser
// sign-in works as it would by hand.

/** The platforms that a command is written for, as `process.platform` names them. */
export type CliToolPlatform = 'win32' | 'darwin' | 'linux'

export type CliTool = {
  id: CliToolId
  /** The tool's own name, as its makers write it. */
  name: string
  /** One line that says what the tool is for. */
  description: string
  /** The program that the check looks for. */
  binary: string
  /** What installs it, on each platform. */
  install: Record<CliToolPlatform, string>
  /** Its sign-in, when it has one. */
  signIn?: {
    /** What the person runs to sign in. */
    command: string
    /** The same on Windows, where it differs. */
    windowsCommand?: string
    /** The arguments of a run that tells whether it is signed in. */
    checkArgs: readonly string[]
    /** Whether that run's answer means signed in. */
    signedIn: (result: { code: number; output: string }) => boolean
  }
}

// not-copy-block: Commands that a terminal runs and program names; the names and lines that a person reads come from the copy.
const CLI_TOOLS: Record<CliToolId, CliTool> = {
  gh: {
    id: 'gh',
    name: copy.shared.cliTools.ghName,
    description: copy.shared.cliTools.ghDescription,
    binary: 'gh',
    install: {
      win32: 'winget install --id GitHub.cli -e',
      darwin: 'brew install gh',
      linux: 'sudo apt install gh',
    },
    signIn: {
      command: 'gh auth login --web',
      checkArgs: ['auth', 'status'],
      // gh's own exit code is its verdict: anything but 0 is not signed in.
      signedIn: ({ code }) => code === 0,
    },
  },
  wrangler: {
    id: 'wrangler',
    name: copy.shared.cliTools.wranglerName,
    description: copy.shared.cliTools.wranglerDescription,
    binary: 'wrangler',
    install: {
      // The .cmd launchers: a plain PowerShell's execution policy blocks the .ps1 ones.
      win32: 'npm.cmd install -g wrangler',
      darwin: 'npm install -g wrangler',
      linux: 'npm install -g wrangler',
    },
    signIn: {
      command: 'wrangler login',
      windowsCommand: 'wrangler.cmd login',
      checkArgs: ['whoami'],
      // wrangler answers 0 whether or not it holds a sign-in, and says which.
      signedIn: ({ code, output }) => code === 0 && !/not authenticated/iu.test(output),
    },
  },
  adb: {
    id: 'adb',
    name: copy.shared.cliTools.adbName,
    description: copy.shared.cliTools.adbDescription,
    binary: 'adb',
    install: {
      win32: 'winget install --id Google.PlatformTools -e',
      darwin: 'brew install --cask android-platform-tools',
      linux: 'sudo apt install adb',
    },
  },
}

export function isCliToolId(value: unknown): value is CliToolId {
  return typeof value === 'string' && (CLI_TOOL_IDS as readonly string[]).includes(value)
}

export function cliTool(id: CliToolId): CliTool {
  return CLI_TOOLS[id]
}

function platformOf(platform: string): CliToolPlatform {
  return platform === 'win32' || platform === 'darwin' ? platform : 'linux'
}

/**
 * A terminal that BuildDog opens on Windows runs PowerShell with the PATH that
 * BuildDog started with, so a tool installed since would not be found in it.
 * This line reads PATH again from where Windows keeps it first.
 */
// not-copy: A PowerShell line that the shell runs.
const WINDOWS_FRESH_PATH =
  "$env:Path = [Environment]::GetEnvironmentVariable('Path','Machine') + ';' + [Environment]::GetEnvironmentVariable('Path','User'); "

/** The line that a terminal on this platform runs to install the tool. */
export function cliToolInstallCommand(tool: CliTool, platform: string): string {
  const command = tool.install[platformOf(platform)]
  // npm itself may have come in since BuildDog started.
  return platform === 'win32' ? `${WINDOWS_FRESH_PATH}${command}` : command
}

/** The line that a terminal on this platform runs to sign in, or null for a tool with no sign-in. */
export function cliToolSignInCommand(tool: CliTool, platform: string): string | null {
  if (!tool.signIn) return null
  return platform === 'win32'
    ? `${WINDOWS_FRESH_PATH}${tool.signIn.windowsCommand ?? tool.signIn.command}`
    : tool.signIn.command
}

/**
 * A line, as a terminal that runs it once and closes types it: the line, then
 * the shell's exit with the line's own outcome, so that the terminal's exit
 * code says whether it worked. Windows PowerShell's `$?` is false after a
 * program that exits with anything but 0.
 */
export function runOnceAndExit(command: string, platform: string): string {
  // not-copy: Shell syntax that the shell runs.
  return platform === 'win32' ? `${command}; if ($?) { exit 0 } else { exit 1 }` : `${command}; exit $?`
}
