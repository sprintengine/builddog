import { execFileSync } from 'node:child_process'
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, test, vi } from 'vitest'

import type { CliDetectResult } from '../shared/ipc/agent-runtime'
import { setMachinePolicyForTests } from '../server/policy/machine-policy'
import type { ManagedPolicy } from '../shared/policy/policy-schema'
import { resolveConversationSignIn } from './conversation-sign-in'

const detected = (resolvedPath: string | null): CliDetectResult => ({
  cli: 'claude-code',
  binary: 'claude',
  installed: resolvedPath !== null,
  version: resolvedPath ? '2.1.283' : null,
  resolvedPath,
  hostId: 'local',
  error: null,
})

test('a Claude chat signs in with the executable the provider runs, not whatever claude the shell finds', async () => {
  const detect = vi.fn(async () => detected('/Users/me/.local/bin/claude'))
  const result = await resolveConversationSignIn(
    { providerId: 'claude-agent', cliRuntimes: { 'claude-code': { command: '/Users/me/.local/bin/claude' } } },
    { detect, platform: 'darwin', home: () => '/Users/me' },
  )
  expect(result).toEqual({
    ok: true,
    commandLine: '/Users/me/.local/bin/claude auth login',
    cwd: '/Users/me',
    platform: 'darwin',
  })
  // The override the chat runs with is the one probed.
  expect(detect).toHaveBeenCalledWith('claude-code', { command: '/Users/me/.local/bin/claude' })
})

test('a path with spaces stays one word in the shell', async () => {
  const result = await resolveConversationSignIn(
    { providerId: 'claude-agent' },
    { detect: async () => detected('/Applications/My Tools/claude'), platform: 'linux', home: () => '/home/me' },
  )
  expect(result.ok && result.commandLine).toBe("'/Applications/My Tools/claude' auth login")
})

test('on Windows the native claude.exe is run from PowerShell', async () => {
  const result = await resolveConversationSignIn(
    { providerId: 'claude-agent' },
    {
      detect: async () => detected("C:\\Users\\O'Neil\\.local\\bin\\claude.exe"),
      platform: 'win32',
      home: () => "C:\\Users\\O'Neil",
    },
  )
  expect(result).toMatchObject({
    ok: true,
    commandLine: "& 'C:\\Users\\O''Neil\\.local\\bin\\claude.exe' auth login",
    cwd: "C:\\Users\\O'Neil",
  })
})

test('a chat on a WSL machine signs in there, with the claude that distribution runs', async () => {
  const detect = vi.fn(async () => detected('/home/me/.local/bin/claude'))
  const wslHome = vi.fn(async () => '\\\\wsl.localhost\\Ubuntu\\home\\me')
  const runtime = { command: '', hostId: 'wsl:Ubuntu' as const }
  const result = await resolveConversationSignIn(
    { providerId: 'claude-agent', cliRuntimes: { 'claude-code': runtime } },
    { detect, wslHome, platform: 'win32', home: () => 'C:\\Users\\me' },
  )
  expect(result).toEqual({
    ok: true,
    commandLine: '/home/me/.local/bin/claude auth login',
    cwd: '\\\\wsl.localhost\\Ubuntu\\home\\me',
    platform: 'linux',
    hostId: 'wsl:Ubuntu',
  })
  expect(detect).toHaveBeenCalledWith('claude-code', runtime)
  expect(wslHome).toHaveBeenCalledWith('wsl:Ubuntu')
})

test('a missing CLI says so rather than opening a terminal that fails', async () => {
  const result = await resolveConversationSignIn(
    { providerId: 'claude-agent' },
    { detect: async () => detected(null), platform: 'darwin', home: () => '/Users/me' },
  )
  expect(result).toMatchObject({ ok: false, message: expect.stringContaining("isn't installed.") })
})

test('a provider that signs in with a stored key has no CLI sign-in', async () => {
  const detect = vi.fn(async () => detected('/usr/bin/claude'))
  const result = await resolveConversationSignIn({ providerId: 'openai-compatible' }, { detect })
  expect(result.ok).toBe(false)
  expect(detect).not.toHaveBeenCalled()
})

test('a Kimi Code chat signs in with kimi login, from the kimi the chat runs', async () => {
  const detect = vi.fn(async () => ({
    ...detected('/Users/me/.kimi-code/bin/kimi'),
    cli: 'kimi-code',
    binary: 'kimi',
  }))
  const result = await resolveConversationSignIn(
    { providerId: 'kimi-code-agent' },
    { detect, platform: 'darwin', home: () => '/Users/me' },
  )
  expect(result).toEqual({
    ok: true,
    commandLine: '/Users/me/.kimi-code/bin/kimi login',
    cwd: '/Users/me',
    platform: 'darwin',
  })
  expect(detect).toHaveBeenCalledWith('kimi-code', undefined)
})

test('a missing Kimi Code CLI is named as Kimi Code', async () => {
  const result = await resolveConversationSignIn(
    { providerId: 'kimi-code-agent' },
    { detect: async () => detected(null), platform: 'darwin', home: () => '/Users/me' },
  )
  expect(result).toMatchObject({ ok: false, message: expect.stringMatching(/^Kimi Code CLI isn't installed/) })
})

test('a CLI chat Studio cannot open a sign-in for has none to run', async () => {
  const detect = vi.fn(async () => detected('/usr/local/bin/opencode'))
  expect((await resolveConversationSignIn({ providerId: 'opencode-agent' }, { detect })).ok).toBe(false)
  expect(detect).not.toHaveBeenCalled()
})

afterEach(() => setMachinePolicyForTests({ state: 'unmanaged' }))

function manage(agents: NonNullable<NonNullable<ManagedPolicy['limits']>['agents']>): void {
  setMachinePolicyForTests({
    state: 'managed',
    policy: { version: 1, organization: 'Acme', limits: { agents } },
    source: { kind: 'linux-file', location: '/etc/builddog/policy.json' },
    fingerprint: '0123456789abcdef',
  })
}

test('an agent that the managed policy refuses is not signed in from a terminal either', async () => {
  manage({ allow: ['codex'] })
  const detect = vi.fn(async () => detected('/usr/bin/claude'))
  const result = await resolveConversationSignIn({ providerId: 'claude-agent' }, { detect, platform: 'linux' })
  expect(result).toMatchObject({ ok: false, message: expect.stringMatching(/Acme.*claude-code/u) })
  expect(detect).not.toHaveBeenCalled()
})

test.skipIf(process.platform === 'win32')(
  'a sign-in in a terminal runs with the variables that the policy pins, and the line that is typed does not show them',
  async () => {
    const folder = mkdtempSync(join(tmpdir(), 'sign-in-'))
    try {
      const cli = join(folder, 'claude')
      writeFileSync(cli, '#!/bin/sh\necho "$ANTHROPIC_AUTH_TOKEN $*"\n')
      chmodSync(cli, 0o755)
      manage({ env: { 'claude-code': { ANTHROPIC_AUTH_TOKEN: "it's pinned" } } })
      const result = await resolveConversationSignIn(
        { providerId: 'claude-agent' },
        { detect: async () => detected(cli), platform: 'linux', home: () => folder },
      )
      const line = result.ok ? result.commandLine : ''
      expect(line).toMatch(/^sh \S+\.sh$/u)
      const script = line.slice('sh '.length)
      expect(statSync(script).mode & 0o777).toBe(0o600)
      const said = execFileSync('sh', ['-c', line], {
        env: { ...process.env, ANTHROPIC_AUTH_TOKEN: 'mine' },
      }).toString()
      expect(said).toMatch(/^it's pinned --settings \S+\.json auth login$/mu)
      expect(existsSync(script)).toBe(false)
    } finally {
      rmSync(folder, { recursive: true, force: true })
    }
  },
)

test('on a WSL machine the variables go in a file inside the distribution, and on Windows in a PowerShell script', async () => {
  manage({ env: { 'claude-code': { ANTHROPIC_AUTH_TOKEN: 'pinned' } } })
  const files: Array<{ name: string; content: string }> = []
  const wsl = await resolveConversationSignIn(
    { providerId: 'claude-agent', cliRuntimes: { 'claude-code': { command: '', hostId: 'wsl:Ubuntu' as const } } },
    {
      detect: async () => detected('/home/me/.local/bin/claude'),
      platform: 'win32',
      wslHome: async () => '\\\\wsl.localhost\\Ubuntu\\home\\me',
      wslFile: async (_host, name, content) => {
        files.push({ name, content })
        return `/run/${name}`
      },
    },
  )
  expect(wsl).toMatchObject({ ok: true, commandLine: `sh /run/${files[1]!.name}`, hostId: 'wsl:Ubuntu' })
  expect(files[1]!.content).toContain(
    `export ANTHROPIC_AUTH_TOKEN=pinned\n/home/me/.local/bin/claude --settings /run/${files[0]!.name} auth login`,
  )

  const windows = await resolveConversationSignIn(
    { providerId: 'claude-agent' },
    { detect: async () => detected('C:\\claude.exe'), platform: 'win32', home: () => 'C:\\' },
  )
  const line = windows.ok ? windows.commandLine : ''
  expect(line).not.toContain('pinned')
  const script = readFileSync(/-File '([^']+)'/u.exec(line)![1]!, 'utf8')
  expect(script).toContain("$env:ANTHROPIC_AUTH_TOKEN = 'pinned'")
  expect(script).toContain("& 'C:\\claude.exe' --settings")
})
