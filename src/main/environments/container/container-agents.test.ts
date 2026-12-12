import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import {
  chmodSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readlinkSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'vitest'

import { AGENTS, IMAGE_CLAUDE_CODE_VERSION, agentKey, containerAgentOfCli } from './container-agents'
import { installAgentLines, installAgentScript } from './container-scripts'

// The agent cache (docs/design/container-chats.md): each agent CLI at one
// version for one architecture is installed once at a place, by a helper with
// the cache writable, under a lock, and appears under its key only once it is whole.

const scratch = mkdtempSync(join(tmpdir(), 'se-container-agents-'))

/** The Claude Code that the installed Agent SDK is paired with, read from its package as npm left it. */
const SDK_CLAUDE_CODE = (
  JSON.parse(readFileSync(join(process.cwd(), 'node_modules/@anthropic-ai/claude-agent-sdk/package.json'), 'utf8')) as {
    claudeCodeVersion: string
  }
).claudeCodeVersion

const codex = AGENTS.find((agent) => agent.cli === 'codex')!
const cursor = AGENTS.find((agent) => agent.cli === 'cursor')!

test('a container’s Claude Code is the one that the Agent SDK is paired with, so the SDK never finds it too old', () => {
  assert.match(SDK_CLAUDE_CODE, /^\d+\.\d+\.\d+$/u)
  assert.equal(IMAGE_CLAUDE_CODE_VERSION, SDK_CLAUDE_CODE)
  const claude = AGENTS.find((agent) => agent.cli === 'claude-code')!
  assert.equal(agentKey(claude, 'arm64'), `claude-code-${SDK_CLAUDE_CODE}-arm64`)
})

test('an npm CLI is keyed by its pinned version and the architecture, a script CLI by a digest of its script', () => {
  assert.equal(agentKey(codex, 'arm64'), 'codex-0.169.0-arm64')
  assert.equal(agentKey(codex, 'amd64'), 'codex-0.169.0-amd64')
  // A moved pin is another key, installed beside the old one.
  assert.equal(agentKey({ ...codex, version: '0.170.0' }, 'arm64'), 'codex-0.170.0-arm64')
  assert.match(agentKey(cursor, 'arm64'), /^cursor-script-[a-f0-9]{12}-arm64$/u)
  assert.notEqual(
    agentKey({ ...cursor, script: 'curl -fsS https://example.com/other | bash' }, 'arm64'),
    agentKey(cursor, 'arm64'),
  )
  assert.throws(() => agentKey(codex, 'arm64; id'))
})

test('a chat’s CLI is the agent for the command it runs; a shell needs none, and one with no Linux install is refused', () => {
  const entries = [
    { id: 'claude-code', displayName: 'Claude Code', binary: 'claude' },
    { id: 'kimi-claude', displayName: 'Kimi on Claude Code', binary: 'claude' },
    { id: 'generic-shell', displayName: 'Generic Shell', binary: 'sh' },
    { id: 'antigravity', displayName: 'Antigravity', binary: 'agy' },
  ]
  const of = (cli: string) => {
    const found = containerAgentOfCli(cli, entries)
    return found.ok ? (found.agent?.cli ?? null) : found.message
  }
  assert.equal(of('claude-code'), 'claude-code')
  assert.equal(of('kimi-claude'), 'claude-code')
  assert.equal(of('generic-shell'), null)
  assert.equal(of('antigravity'), 'Antigravity has no Linux build BuildDog can install, so a container cannot run it.')
  // An id that Studio does not know is the container's server's to refuse.
  assert.equal(of('unknown'), null)
})

test('the install runs in a helper with the cache writable, made like every other container', () => {
  const script = installAgentScript({
    agent: codex,
    image: 'sprintengine-studio-agent:0123456789ab',
    context: 'colima',
  })
  assert.match(
    script,
    /^docker --context colima volume create --label sprintengine\.studio\.agents=1 sprintengine-agents /u,
  )
  assert.match(
    script,
    /\ndocker --context colima run --rm --label sprintengine\.studio\.container=1 --cap-drop ALL --security-opt no-new-privileges -u node /u,
  )
  assert.match(script, / -v sprintengine-agents:\/studio-agents sprintengine-studio-agent:0123456789ab sh -c /u)
  assert.doesNotMatch(script, /studio-logins|studio-repos|--network/u)
  assert.match(
    installAgentScript({ agent: codex, image: 'sprintengine-studio-agent:x', network: 'none' }),
    / --network none /u,
  )
  assert.throws(() => installAgentScript({ agent: codex, image: 'sprintengine-studio-agent:x', volume: 'other; id' }))
})

/** Stand-ins for the helper's tools: its architecture, a flock that writes down what it was asked, and npm. */
function fakeBin(name: string, npm: string): string {
  const dir = join(scratch, name)
  mkdirSync(dir, { recursive: true })
  const tools: Record<string, string> = {
    dpkg: 'echo arm64',
    flock: `echo "$*" >> "${join(dir, 'flock-asked')}"`,
    npm,
    // macOS's mv has no -T; a rename of a link over nothing is the same here.
    mv: 'if [ "$1" = -T ]; then shift; fi; exec /bin/mv "$@"',
  }
  for (const [tool, body] of Object.entries(tools)) {
    writeFileSync(join(dir, tool), `#!/bin/sh\n${body}\n`)
    chmodSync(join(dir, tool), 0o755)
  }
  return dir
}

const npmThatInstalls = [
  'while [ $# -gt 0 ]; do case "$1" in --prefix) prefix="$2"; shift ;; esac; shift; done',
  'echo installed >> "$prefix/../../npm-ran"',
  'mkdir -p "$prefix/bin" && printf "#!/bin/sh\\n" > "$prefix/bin/codex" && chmod +x "$prefix/bin/codex"',
].join('\n')

function runInstall(bin: string, cache: string) {
  return spawnSync('/bin/sh', ['-c', installAgentLines(codex).replaceAll('/studio-agents', cache)], {
    env: { ...process.env, PATH: `${bin}:${process.env.PATH}` },
    encoding: 'utf8',
  })
}

test('an agent is installed once under its lock, and appears under its key only once it is whole', () => {
  const cache = mkdtempSync(join(scratch, 'cache-'))
  const bin = fakeBin('installs', npmThatInstalls)
  const first = runInstall(bin, cache)
  assert.equal(first.status, 0, first.stderr)
  // Said as the install starts, so that it is a step that a chat shows, and then that it is done.
  assert.equal(first.stdout, '@@agent installing\n@@agent installed\n')
  const entry = join(cache, 'codex-0.169.0-arm64')
  assert.ok(lstatSync(entry).isSymbolicLink())
  assert.equal(readlinkSync(entry), '.store/codex-0.169.0-arm64')
  assert.ok(existsSync(join(entry, 'bin', 'codex')))
  // The lock is the agent's own, taken before the cache is looked at.
  assert.equal(readFileSync(join(bin, 'flock-asked'), 'utf8').trim(), '-w 900 9')
  assert.ok(existsSync(join(cache, '.codex-0.169.0-arm64.lock')))
  // A second install, as a second chat that waited on the lock makes, finds it and installs nothing.
  const second = runInstall(bin, cache)
  assert.equal(second.status, 0, second.stderr)
  // Found at once: no install is said.
  assert.equal(second.stdout, '@@agent present\n')
  assert.equal(readFileSync(join(cache, 'npm-ran'), 'utf8'), 'installed\n')
})

test('an install that fails leaves nothing that a container would trust, and says why', () => {
  const cache = mkdtempSync(join(scratch, 'cache-'))
  const bin = fakeBin(
    'offline',
    [
      'echo "npm error code EAI_AGAIN" >&2',
      'echo "npm error request to https://registry.npmjs.org/@openai%2fcodex failed, reason: getaddrinfo EAI_AGAIN" >&2',
      'echo "npm error A complete log of this run can be found in: /tmp/npm-cache/_logs/x.log" >&2',
      'exit 1',
    ].join('\n'),
  )
  const failed = runInstall(bin, cache)
  assert.equal(failed.status, 3)
  assert.doesNotMatch(failed.stdout, /@@agent (installed|present)/u)
  assert.equal(
    failed.stderr.trim().split('\n').pop(),
    'npm error request to https://registry.npmjs.org/@openai%2fcodex failed, reason: getaddrinfo EAI_AGAIN',
  )
  assert.equal(existsSync(join(cache, 'codex-0.169.0-arm64')), false)
  assert.equal(existsSync(join(cache, '.store', 'codex-0.169.0-arm64')), false)
  // A half-made folder from an install that was cut short is started again, never used.
  mkdirSync(join(cache, '.store', 'codex-0.169.0-arm64', 'lib'), { recursive: true })
  const again = runInstall(fakeBin('again', npmThatInstalls), cache)
  assert.match(again.stdout, /^@@agent installed$/mu)
  assert.equal(existsSync(join(cache, '.store', 'codex-0.169.0-arm64', 'lib')), false)
})
