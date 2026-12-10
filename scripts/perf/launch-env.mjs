// What the measuring scripts that launch the built app share: the environment
// that a measured launch runs under, and the Electron that runs it.

import { createRequire } from 'node:module'
import { join } from 'node:path'

const require = createRequire(import.meta.url)

// A launch is measured under an ALLOWLISTED environment, not this process's.
// The harness is usually run from an agent terminal inside a running studio
// dev host, whose environment carries `ELECTRON_RENDERER_URL`,
// `NODE_ENV=development` and friends. If the launch inherited those, the app
// under measurement would quietly load the host's vite dev server instead of
// the build that was asked for, and report numbers for somebody else's
// renderer. Only the OS-level variables that Electron and the shell need are
// passed through.
const PASSTHROUGH_ENV_KEYS = [
  'PATH',
  'HOME',
  'SHELL',
  'USER',
  'LOGNAME',
  'LANG',
  'LC_ALL',
  'TMPDIR',
  'TERM',
  'DISPLAY',
  'XDG_RUNTIME_DIR',
  'XDG_CONFIG_HOME',
  'APPDATA',
  'LOCALAPPDATA',
  'USERPROFILE',
  'ProgramData',
  'ProgramFiles',
  'SystemRoot',
  'windir',
  'COMSPEC',
  'PATHEXT',
  'TEMP',
  'TMP',
  'NUMBER_OF_PROCESSORS',
]

// The app keeps its secrets with the system keychain. On a Mac where a person
// is signed in, a measured launch asked for the keychain, put a prompt on
// their screen and waited for an answer. This switch keeps every measured
// launch off the real keychain.
export const MOCK_KEYCHAIN = '--use-mock-keychain'

export function launchEnv(profileDir, source = process.env) {
  const env = {}
  for (const key of PASSTHROUGH_ENV_KEYS) {
    if (source[key] !== undefined) env[key] = source[key]
  }
  env.SPRINTENGINE_STARTUP_TIMELINE = '1'
  env.SPRINTENGINE_USER_DATA_DIR = profileDir
  env.SPRINTENGINE_ALLOW_MULTI_INSTANCE = '1'
  // A fresh profile scans Claude Code's and Codex's saved sessions for the
  // import offer; on a machine with thousands of them that scan is part of the
  // boot being timed. Empty directories inside the profile keep the numbers
  // about the build rather than about whose machine ran it.
  env.CLAUDE_CONFIG_DIR = join(profileDir, 'claude-config')
  env.CODEX_HOME = join(profileDir, 'codex-home')
  return env
}

// The measured checkout's own Electron, so that its native modules match the
// runtime that loads them; this harness's copy when the checkout has none.
export function electronBinary(appRoot) {
  try {
    return createRequire(join(appRoot, 'package.json'))('electron')
  } catch {
    return require('electron')
  }
}
