// The world that a screenshot run starts the app in: a throwaway profile, a
// home folder of its own, the stand-in agent on its PATH, and a small git
// project with some history and some changes.
//
// The run gets its own home folder so that nothing from the machine it runs on
// reaches a screenshot: no real chats, keys, SSH machines or GitHub account.
// It also makes the pictures the same from one machine to the next.

import { execFileSync } from 'node:child_process'
import { mkdirSync, readFileSync, symlinkSync, writeFileSync, chmodSync, existsSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

import { MOCK_KEYCHAIN, electronBinary, launchEnv } from '../perf/launch-env.mjs'

export const PROJECT_NAME = 'parser-kit'

function storeVersion(root) {
  const source = readFileSync(join(root, 'src/renderer/src/store/slices/persistenceSlice.ts'), 'utf8')
  const match = source.match(/WORKSPACE_STORE_VERSION = (\d+)/)
  if (!match) throw new Error('could not read WORKSPACE_STORE_VERSION from persistenceSlice.ts')
  return Number(match[1])
}

function which(name) {
  try {
    return execFileSync('/bin/sh', ['-c', `command -v ${name}`], { encoding: 'utf8' }).trim() || null
  } catch {
    return null
  }
}

const GIT_IDENTITY = {
  GIT_AUTHOR_NAME: 'Dev',
  GIT_AUTHOR_EMAIL: 'dev@example.com',
  GIT_COMMITTER_NAME: 'Dev',
  GIT_COMMITTER_EMAIL: 'dev@example.com',
}

function git(cwd, ...args) {
  execFileSync('git', args, { cwd, stdio: 'ignore', env: { ...process.env, ...GIT_IDENTITY } })
}

function write(path, text) {
  writeFileSync(path, text)
}

// A project that fills the Files, Git and diff screens: three commits, a second
// branch, a stash, a changed file and a new one.
function makeProject(dir) {
  mkdirSync(join(dir, 'src'), { recursive: true })
  git(dir, 'init', '-q', '-b', 'main')
  write(join(dir, 'README.md'), '# parser-kit\n\nA small parser for a configuration language.\n')
  write(
    join(dir, 'src', 'lexer.ts'),
    "export type Token = { kind: string; text: string }\n\nexport function lex(source: string): Token[] {\n  return source.split(/\\s+/).filter(Boolean).map((text) => ({ kind: 'word', text }))\n}\n",
  )
  git(dir, 'add', '.')
  git(dir, 'commit', '-qm', 'Start the lexer')
  write(
    join(dir, 'src', 'parser.ts'),
    "import { lex } from './lexer'\n\nexport function parse(source: string) {\n  return lex(source)\n}\n",
  )
  git(dir, 'add', '.')
  git(dir, 'commit', '-qm', 'Add a parser that wraps the lexer')
  git(dir, 'checkout', '-q', '-b', 'spans')
  write(join(dir, 'src', 'span.ts'), 'export type Span = { start: number; end: number }\n')
  git(dir, 'add', '.')
  git(dir, 'commit', '-qm', 'Add source spans')
  git(dir, 'checkout', '-q', 'main')
  write(join(dir, 'README.md'), '# parser-kit\n\nA small parser for a configuration language.\n\nWork in progress.\n')
  git(dir, 'stash', 'push', '-q', '-m', 'README note')
  write(
    join(dir, 'src', 'lexer.ts'),
    "export type Token = { kind: string; text: string; start: number }\n\nexport function lex(source: string): Token[] {\n  const tokens: Token[] = []\n  let start = 0\n  for (const text of source.split(/\\s+/)) {\n    if (text) tokens.push({ kind: 'word', text, start })\n    start += text.length + 1\n  }\n  return tokens\n}\n",
  )
  write(join(dir, 'NOTES.md'), "- Keep every token's source span.\n- Nothing may be dropped.\n")
}

// The shell that the app asks for a person's PATH, and starts terminals in.
// It runs zsh without any startup files, so the answer is the PATH that this
// run hands the app, and the machine's own `opencode` cannot shadow the
// stand-in.
const SHELL_WRAPPER = `#!/bin/sh
case "$1" in
  -*c) shift; exec /bin/zsh -f -c "$@" ;;
esac
exec /bin/zsh -f "$@"
`

/**
 * Makes everything under `work`: `profile` (the app's data), `home`, `bin`
 * and `projects/parser-kit`. Returns the paths and the environment to launch
 * with.
 */
export function prepareWorld(root, work, { firstRun = false } = {}) {
  const profile = join(work, 'profile')
  const home = join(work, 'home')
  const bin = join(work, 'bin')
  const projects = join(work, 'projects')
  const project = join(projects, PROJECT_NAME)
  for (const dir of [profile, home, bin, project]) mkdirSync(dir, { recursive: true })

  write(join(home, '.gitconfig'), '[user]\n\tname = Dev\n\temail = dev@example.com\n[init]\n\tdefaultBranch = main\n')
  if (!existsSync(join(project, '.git'))) makeProject(project)

  const links = {
    opencode: join(root, 'tests', 'docker', 'bin', 'opencode'),
    node: process.execPath,
    git: which('git'),
    docker: which('docker'),
  }
  for (const [name, target] of Object.entries(links)) {
    if (target && !existsSync(join(bin, name))) symlinkSync(target, join(bin, name))
  }
  // The app asks only a shell named zsh or bash for its PATH.
  mkdirSync(join(work, 'shell'), { recursive: true })
  const shell = join(work, 'shell', 'zsh')
  write(shell, SHELL_WRAPPER)
  chmodSync(shell, 0o755)

  if (!firstRun) {
    const version = storeVersion(root)
    // A solid window: the glass material lets the desktop show through, and a
    // capture of the window draws that part as a flat grey.
    const appSettings = { firstRunSetupDone: true, appearance: { windowMaterial: 'solid' } }
    const envelope = { state: { appSettings }, version }
    // The app keeps the settings envelope as a JSON string inside the backup.
    const backup = { version, writtenAt: new Date().toISOString(), data: { settings: JSON.stringify(envelope) } }
    write(join(profile, 'workspace-backup.json'), JSON.stringify(backup))
  }

  write(join(profile, 'window-material.json'), JSON.stringify({ material: 'solid' }))

  const env = launchEnv(profile)
  delete env.SPRINTENGINE_STARTUP_TIMELINE
  env.HOME = home
  env.SHELL = shell
  env.PATH = [bin, '/usr/bin', '/bin', '/usr/sbin', '/sbin'].join(':')
  env.SPRINTENGINE_TEST_OPEN_DIR = project
  // A made-up tailnet, so Settings ▸ Remote never lists the real machines.
  const tailnet = join(work, 'tailnet.json')
  write(tailnet, JSON.stringify({ self: 'mac-mini', nodes: { 'mac-mini': '100.64.0.11', 'build-box': '100.64.0.12' } }))
  env.SPRINTENGINE_TEST_TAILSCALE_CLI = join(root, 'tests', 'docker', 'bin', 'tailscale')
  env.STUDIO_TAILNET_FILE = tailnet
  // zsh's own prompt names the machine, which a picture should not show.
  env.PS1 = 'dev %1~ %# '
  env.SPRINTENGINE_DIAGNOSTICS = '1'
  // Docker's contexts (Colima's, Docker Desktop's) live in the real home's
  // .docker folder, so the container screens reach the machine's Docker.
  env.DOCKER_CONFIG = process.env.DOCKER_CONFIG ?? join(homedir(), '.docker')
  return { profile, home, project, env }
}

/** Starts the built app on a prepared world and waits for its main window. */
export async function launchApp(root, world) {
  const { createRequire } = await import('node:module')
  const require = createRequire(import.meta.url)
  const { _electron } = require('playwright-core')
  const app = await _electron.launch({
    executablePath: electronBinary(root),
    args: [MOCK_KEYCHAIN, root],
    env: world.env,
    cwd: root,
  })
  const deadline = Date.now() + 60_000
  let page = null
  while (!page) {
    page = app.windows().find((win) => /index\.html/.test(win.url()) && !/aux=/.test(win.url())) ?? null
    if (!page && Date.now() > deadline) throw new Error('the main window never opened')
    if (!page) await new Promise((resolve) => setTimeout(resolve, 100))
  }
  await page.waitForLoadState('domcontentloaded')
  return { app, page }
}
