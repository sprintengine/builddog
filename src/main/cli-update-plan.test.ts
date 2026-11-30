import assert from 'node:assert/strict'
import { test } from 'vitest'

import type { PluginManifest } from '../shared/plugin-manifest'
import type { CliInstallFs } from './cli-version-advisory'
import { helpListsSubcommand, planCliUpdate, shellWord, updateCommandOfPlan } from './cli-update-plan'

const claude = {
  binary: 'claude',
  displayName: 'Claude Code',
  package: { npm: '@anthropic-ai/claude-code', brew: 'claude-code' },
  update: { args: ['update'] },
} as Pick<PluginManifest, 'binary' | 'displayName' | 'package' | 'update' | 'selfUpdate'>

const codex = {
  binary: 'codex',
  displayName: 'Codex',
  package: { npm: '@openai/codex', brew: 'codex' },
} as Pick<PluginManifest, 'binary' | 'displayName' | 'package' | 'update' | 'selfUpdate'>

// A machine's files: each link and where it ends, and the files that exist.
function fakeFs(links: Record<string, string>, files: string[] = []): CliInstallFs {
  return {
    realPath: (path) => links[path] ?? (files.includes(path) ? path : null),
    exists: (path) => files.includes(path) || Object.values(links).includes(path),
  }
}

function plan(
  cli: string,
  manifest: typeof claude,
  resolvedPath: string,
  links: Record<string, string> = {},
  files: string[] = [],
) {
  const fs = fakeFs(links, files)
  return planCliUpdate({ cli, manifest, resolvedPath, realPath: fs.realPath(resolvedPath), fs })
}

test("Claude Code's own install runs `claude update` from the file detection found", () => {
  const result = plan('claude-code', claude, '/Users/dev/.local/bin/claude', {
    '/Users/dev/.local/bin/claude': '/Users/dev/.local/share/claude/versions/2.1.300',
  })
  assert.equal(result.kind, 'run')
  if (result.kind !== 'run') return
  assert.equal(result.source, 'native')
  // The absolute file, never the bare name a login bash may not have on PATH.
  assert.deepEqual(result.executable, { path: '/Users/dev/.local/bin/claude' })
  assert.deepEqual(result.args, ['update'])
  assert.equal(result.command, 'claude update')
})

test('a Homebrew cask is upgraded by the brew whose prefix holds it', () => {
  const result = plan(
    'codex',
    codex,
    '/opt/homebrew/bin/codex',
    { '/opt/homebrew/bin/codex': '/opt/homebrew/Caskroom/codex/0.161.0/bin/codex' },
    ['/opt/homebrew/bin/brew'],
  )
  assert.equal(result.kind, 'run')
  if (result.kind !== 'run') return
  assert.equal(result.source, 'homebrew')
  assert.deepEqual(result.executable, { path: '/opt/homebrew/bin/brew' })
  assert.deepEqual(result.args, ['upgrade', '--cask', 'codex'])
  assert.equal(result.command, 'brew upgrade --cask codex')
})

test('a Homebrew formula is upgraded by name, from an Intel prefix too', () => {
  const result = plan(
    'claude-code',
    claude,
    '/usr/local/bin/claude',
    { '/usr/local/bin/claude': '/usr/local/Cellar/claude-code/2.1.0/bin/claude' },
    ['/usr/local/bin/brew'],
  )
  assert.equal(result.kind, 'run')
  if (result.kind !== 'run') return
  assert.deepEqual(result.executable, { path: '/usr/local/bin/brew' })
  assert.deepEqual(result.args, ['upgrade', 'claude-code'])
})

test('a keg whose brew is gone is the person to update, with the command', () => {
  const result = plan('codex', codex, '/opt/homebrew/bin/codex', {
    '/opt/homebrew/bin/codex': '/opt/homebrew/Caskroom/codex/0.161.0/bin/codex',
  })
  assert.equal(result.kind, 'manual')
  if (result.kind !== 'manual') return
  assert.equal(result.command, 'brew upgrade --cask codex')
})

test('an npm global is updated into its own prefix by the npm beside it', () => {
  const result = plan(
    'codex',
    codex,
    '/Users/dev/.nvm/versions/node/v22/bin/codex',
    {
      '/Users/dev/.nvm/versions/node/v22/bin/codex':
        '/Users/dev/.nvm/versions/node/v22/lib/node_modules/@openai/codex/bin/codex.js',
    },
    ['/Users/dev/.nvm/versions/node/v22/bin/npm'],
  )
  assert.equal(result.kind, 'run')
  if (result.kind !== 'run') return
  assert.equal(result.source, 'npm')
  assert.deepEqual(result.executable, { path: '/Users/dev/.nvm/versions/node/v22/bin/npm' })
  assert.deepEqual(result.args, [
    'install',
    '-g',
    '--prefix',
    '/Users/dev/.nvm/versions/node/v22',
    '@openai/codex@latest',
  ])
})

test('an npm prefix with no npm in it asks PATH for one', () => {
  const result = plan('codex', codex, '/Users/dev/.npm-global/bin/codex', {
    '/Users/dev/.npm-global/bin/codex': '/Users/dev/.npm-global/lib/node_modules/@openai/codex/bin/codex.js',
  })
  assert.equal(result.kind, 'run')
  if (result.kind !== 'run') return
  assert.deepEqual(result.executable, { onPath: 'npm' })
})

test("Codex's standalone install runs its own `codex update`, with the home it lives in", () => {
  const result = plan('codex', codex, '/Users/dev/.local/bin/codex', {
    '/Users/dev/.local/bin/codex': '/Users/dev/.codex/packages/standalone/releases/0.145.0/codex',
  })
  assert.equal(result.kind, 'run')
  if (result.kind !== 'run') return
  assert.equal(result.source, 'native')
  assert.deepEqual(result.executable, { path: '/Users/dev/.local/bin/codex' })
  assert.deepEqual(result.args, ['update'])
  assert.deepEqual(result.env, { CODEX_HOME: '/Users/dev/.codex' })
  // An older Codex has no `update`; the installer is what to offer then.
  assert.equal(result.requiresSubcommand, 'update')
  assert.match(result.fallbackCommand ?? '', /install\.sh/)
})

test('a Codex nothing can account for runs nothing, and offers its installer', () => {
  const result = plan('codex', codex, '/Users/dev/.local/bin/codex', {}, ['/Users/dev/.local/bin/codex'])
  assert.equal(result.kind, 'manual')
  if (result.kind !== 'manual') return
  assert.equal(result.source, 'unknown')
  assert.match(result.command ?? '', /install\.sh/)
  assert.match(result.reason, /cannot tell how Codex/)
})

test('a Claude Code from an unknown place still has its own updater, which knows every install', () => {
  const result = plan('claude-code', claude, '/Users/dev/bin/claude', {}, ['/Users/dev/bin/claude'])
  assert.equal(result.kind, 'run')
  if (result.kind !== 'run') return
  assert.equal(result.source, 'cli-updater')
  assert.deepEqual(result.executable, { path: '/Users/dev/bin/claude' })
})

test('the package managers npm does not own update their own trees', () => {
  const pnpm = plan('codex', codex, '/Users/dev/Library/pnpm/codex', {}, ['/Users/dev/Library/pnpm/codex'])
  assert.equal(pnpm.kind === 'run' && pnpm.command, 'pnpm add -g @openai/codex@latest')
  const bun = plan('codex', codex, '/Users/dev/.bun/bin/codex', {}, ['/Users/dev/.bun/bin/codex'])
  assert.equal(bun.kind === 'run' && bun.command, 'bun add -g @openai/codex@latest')
  const volta = plan('codex', codex, '/Users/dev/.volta/bin/codex', {}, ['/Users/dev/.volta/bin/codex'])
  assert.equal(volta.kind === 'run' && volta.command, 'volta install @openai/codex@latest')
  const yarn = plan('codex', codex, '/Users/dev/.yarn/bin/codex', {}, ['/Users/dev/.yarn/bin/codex'])
  assert.equal(yarn.kind === 'run' && yarn.command, 'yarn global add @openai/codex@latest')
  // mise's shim is a link to mise itself: it is mise's to upgrade, by hand.
  const mise = plan('codex', codex, '/Users/dev/.local/share/mise/shims/codex', {
    '/Users/dev/.local/share/mise/shims/codex': '/opt/homebrew/Cellar/mise/2026.1.0/bin/mise',
  })
  assert.equal(mise.kind, 'manual')
  assert.equal(mise.kind === 'manual' && mise.command, 'mise upgrade')
})

test('the advisory shows a manual plan as a command to copy, not to run', () => {
  const manual = plan('codex', codex, '/Users/dev/.local/bin/codex', {}, ['/Users/dev/.local/bin/codex'])
  assert.deepEqual(updateCommandOfPlan(manual), {
    kind: 'manual',
    command: 'curl -fsSL https://chatgpt.com/codex/install.sh | sh',
    manual: true,
  })
  const brew = plan(
    'codex',
    codex,
    '/opt/homebrew/bin/codex',
    { '/opt/homebrew/bin/codex': '/opt/homebrew/Caskroom/codex/0.161.0/bin/codex' },
    ['/opt/homebrew/bin/brew'],
  )
  assert.deepEqual(updateCommandOfPlan(brew), { kind: 'brew', command: 'brew upgrade --cask codex' })
})

test('a help text lists a subcommand only in its commands list', () => {
  const help = 'Commands:\n  exec              Run Codex\n  update            Update Codex to the latest version\n'
  assert.equal(helpListsSubcommand(help, 'update'), true)
  assert.equal(helpListsSubcommand('Commands:\n  exec   Run\n\nArguments: update your files', 'update'), false)
})

test('a path with a space is quoted for the command shown', () => {
  assert.equal(shellWord('/Users/dev/My Tools/npm'), "'/Users/dev/My Tools/npm'")
  assert.equal(shellWord('@openai/codex@latest'), '@openai/codex@latest')
})
