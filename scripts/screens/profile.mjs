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
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { MOCK_KEYCHAIN, electronBinary, launchEnv } from '../perf/launch-env.mjs'

export const PROJECT_NAME = 'parser-kit'

// The checkout that these screens come from. The stand-ins are taken from it,
// and not from the build that is walked, so that both sides of a comparison
// talk to the same ones.
const HARNESS = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..')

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

// Each commit is dated the start of a day, a set number of days back, so that
// two runs on one day show the same dates and make the same commit ids.
export function git(cwd, daysAgo, ...args) {
  const date = `${(Math.floor(Date.now() / 86_400_000) - daysAgo) * 86_400} +0000`
  const dates = { GIT_AUTHOR_DATE: date, GIT_COMMITTER_DATE: date }
  execFileSync('git', args, { cwd, stdio: 'ignore', env: { ...process.env, ...GIT_IDENTITY, ...dates } })
}

function write(path, text) {
  writeFileSync(path, text)
}

// A project that fills the Files, Git and diff screens: three commits, a second
// branch, a stash, a changed file and a new one.
function makeProject(dir) {
  mkdirSync(join(dir, 'src'), { recursive: true })
  git(dir, 5, 'init', '-q', '-b', 'main')
  write(join(dir, 'README.md'), '# parser-kit\n\nA small parser for a configuration language.\n')
  write(
    join(dir, 'src', 'lexer.ts'),
    "export type Token = { kind: string; text: string }\n\nexport function lex(source: string): Token[] {\n  return source.split(/\\s+/).filter(Boolean).map((text) => ({ kind: 'word', text }))\n}\n",
  )
  git(dir, 5, 'add', '.')
  git(dir, 5, 'commit', '-qm', 'Start the lexer')
  write(
    join(dir, 'src', 'parser.ts'),
    "import { lex } from './lexer'\n\nexport function parse(source: string) {\n  return lex(source)\n}\n",
  )
  git(dir, 4, 'add', '.')
  git(dir, 4, 'commit', '-qm', 'Add a parser that wraps the lexer')
  git(dir, 3, 'checkout', '-q', '-b', 'spans')
  write(join(dir, 'src', 'span.ts'), 'export type Span = { start: number; end: number }\n')
  git(dir, 3, 'add', '.')
  git(dir, 3, 'commit', '-qm', 'Add source spans')
  git(dir, 2, 'checkout', '-q', 'main')
  write(join(dir, 'README.md'), '# parser-kit\n\nA small parser for a configuration language.\n\nWork in progress.\n')
  git(dir, 2, 'stash', 'push', '-q', '-m', 'README note')
  write(
    join(dir, 'src', 'lexer.ts'),
    "export type Token = { kind: string; text: string; start: number }\n\nexport function lex(source: string): Token[] {\n  const tokens: Token[] = []\n  let start = 0\n  for (const text of source.split(/\\s+/)) {\n    if (text) tokens.push({ kind: 'word', text, start })\n    start += text.length + 1\n  }\n  return tokens\n}\n",
  )
  write(join(dir, 'NOTES.md'), "- Keep every token's source span.\n- Nothing may be dropped.\n")
}

// A repository of plugins and skills on a git host that is a folder here: the
// home's .gitconfig reads PLUGIN_HOST from it, so adding the repository to the
// catalogue needs no network. Its one commit has a fixed date, so its id is the
// same in every run.
const PLUGIN_HOST = 'https://git.example.com/'
const PLUGIN_DATE = '2026-01-05T09:00:00+0000'
export const PLUGIN_REPOSITORY = 'https://git.example.com/acme/team-plugins'

function makePluginRepository(dir) {
  const about = 'Writes the changelog and checks a release before it goes out.'
  const skill = (name, description, body) => `---\nname: ${name}\ndescription: ${description}\n---\n\n${body}\n`
  const files = {
    '.claude-plugin/marketplace.json': JSON.stringify({
      name: 'team-plugins',
      owner: { name: 'acme' },
      plugins: [{ name: 'release-kit', source: './plugins/release-kit', description: about }],
    }),
    'plugins/release-kit/.claude-plugin/plugin.json': JSON.stringify({
      name: 'release-kit',
      version: '1.2.0',
      description: about,
      author: { name: 'acme' },
    }),
    'plugins/release-kit/.mcp.json': JSON.stringify({
      mcpServers: { 'release-notes': { command: 'npx', args: ['release-notes-server'] } },
    }),
    'plugins/release-kit/skills/changelog/SKILL.md': skill(
      'changelog',
      'Write the changelog for a release from its commits.',
      '# Changelog\n\n1. List the commits since the last tag.\n2. Group them by what changes for a person.\n3. Leave out what nobody would notice.',
    ),
    'plugins/release-kit/skills/release-check/SKILL.md': skill(
      'release-check',
      'Check that a release is ready to go out.',
      '# Release check\n\nRun the tests, then read the changelog once more.',
    ),
  }
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, path)), { recursive: true })
    write(join(dir, path), text)
  }
  const run = (...args) =>
    execFileSync('git', args, {
      cwd: dir,
      stdio: 'ignore',
      env: { ...process.env, ...GIT_IDENTITY, GIT_AUTHOR_DATE: PLUGIN_DATE, GIT_COMMITTER_DATE: PLUGIN_DATE },
    })
  run('init', '-q', '-b', 'main')
  // The app reads a repository without its files' contents first, as a git host lets it.
  run('config', 'uploadpack.allowFilter', 'true')
  run('config', 'uploadpack.allowAnySHA1InWant', 'true')
  run('add', '.')
  run('commit', '-qm', 'Add the release kit')
}

// The shell that the app asks for a person's PATH, and starts terminals in.
// It runs the system's zsh, or bash where there is no zsh (a hosted Linux
// runner), without any startup files, so the answer is the PATH that this run
// hands the app, and the machine's own `opencode` cannot shadow the stand-in.
function shellWrapper() {
  const [real, bare] = existsSync('/bin/zsh') ? ['/bin/zsh', '-f'] : ['/bin/bash', '--norc --noprofile']
  return `#!/bin/sh
case "$1" in
  -*c) shift; exec ${real} ${bare} -c "$@" ;;
esac
exec ${real} ${bare} "$@"
`
}

// An SSH machine that another of the person's machines shares, as this one
// last heard of it. It is a port of this computer that nothing answers on, so
// opening it fails at once, and nothing leaves the computer.
function learnedPlaces() {
  const at = Date.now() - 86_400_000
  const place = { id: 'place-build-box', name: 'build-box', addedAt: at, kind: 'ssh', ssh: 'dev@127.0.0.1:1' }
  const lists = [{ addedBy: 'place-mac-mini', at, places: [place] }]
  return { version: 1, own: null, learned: { lists, records: [] }, written: [] }
}

/**
 * Makes everything under `work`: `profile` (the app's data), `home`, `bin`,
 * `git-host` and `projects/parser-kit`. Returns the paths and the environment to launch
 * with.
 */
export function prepareWorld(root, work, { firstRun = false } = {}) {
  const profile = join(work, 'profile')
  const home = join(work, 'home')
  const bin = join(work, 'bin')
  const projects = join(work, 'projects')
  const project = join(projects, PROJECT_NAME)
  for (const dir of [profile, home, bin, project]) mkdirSync(dir, { recursive: true })

  const gitHost = join(work, 'git-host')
  write(
    join(home, '.gitconfig'),
    '[user]\n\tname = Dev\n\temail = dev@example.com\n[init]\n\tdefaultBranch = main\n' +
      `[url "file://${gitHost}/"]\n\tinsteadOf = ${PLUGIN_HOST}\n[protocol "file"]\n\tallow = always\n`,
  )
  const plugins = join(gitHost, 'acme', 'team-plugins.git')
  if (!existsSync(plugins)) makePluginRepository(plugins)
  if (!existsSync(join(project, '.git'))) makeProject(project)

  const links = {
    opencode: join(HARNESS, 'tests', 'docker', 'bin', 'opencode'),
    node: process.execPath,
    git: which('git'),
    docker: which('docker'),
    ssh: which('ssh'),
  }
  for (const [name, target] of Object.entries(links)) {
    if (target && !existsSync(join(bin, name))) symlinkSync(target, join(bin, name))
  }
  // The app asks only a shell named zsh or bash for its PATH.
  mkdirSync(join(work, 'shell'), { recursive: true })
  const shell = join(work, 'shell', 'zsh')
  write(shell, shellWrapper())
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

  if (!firstRun) write(join(profile, 'shared-places.json'), JSON.stringify(learnedPlaces()))

  write(join(profile, 'window-material.json'), JSON.stringify({ material: 'solid' }))

  const env = launchEnv(profile)
  delete env.BUILDDOG_STARTUP_TIMELINE
  // xvfb-run guards its display with a cookie file, which it names here.
  if (process.env.XAUTHORITY) env.XAUTHORITY = process.env.XAUTHORITY
  env.HOME = home
  env.SHELL = shell
  env.PATH = [bin, '/usr/bin', '/bin', '/usr/sbin', '/sbin'].join(':')
  env.BUILDDOG_TEST_OPEN_DIR = project
  // A made-up tailnet, so Settings ▸ Remote never lists the real machines.
  const tailnet = join(work, 'tailnet.json')
  write(tailnet, JSON.stringify({ self: 'mac-mini', nodes: { 'mac-mini': '100.64.0.11', 'build-box': '100.64.0.12' } }))
  env.BUILDDOG_TEST_TAILSCALE_CLI = join(HARNESS, 'tests', 'docker', 'bin', 'tailscale')
  env.STUDIO_TAILNET_FILE = tailnet
  // zsh's own prompt names the machine, which a picture should not show.
  env.PS1 = 'dev %1~ %# '
  env.BUILDDOG_DIAGNOSTICS = '1'
  // Docker's contexts (Colima's, Docker Desktop's) live in the real home's
  // .docker folder, so the container screens reach the machine's Docker.
  env.DOCKER_CONFIG = process.env.DOCKER_CONFIG ?? join(homedir(), '.docker')
  return { profile, home, project, env }
}

/** Starts the built app on a prepared world and waits for its main window. */
/** Closes an app, and ends its process when it does not close by itself. */
export async function closeApp(app) {
  let running
  try {
    running = app.process()
  } catch {
    return // It has already gone.
  }
  await withinTime(app.close(), 20_000, 'closing the app').catch(() => running.kill('SIGKILL'))
}

/** What `work` comes to, or a TimeLimitError once `ms` have gone by. */
export async function withinTime(work, ms, what) {
  let timer
  const late = new Promise((_resolve, reject) => {
    timer = setTimeout(() => {
      const error = new Error(`${what} took longer than ${Math.round(ms / 1000)} seconds`)
      error.name = 'TimeLimitError'
      reject(error)
    }, ms)
  })
  try {
    return await Promise.race([work, late])
  } finally {
    clearTimeout(timer)
  }
}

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
