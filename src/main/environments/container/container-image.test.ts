import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'vitest'

import {
  containerAgentFor,
  IMAGE_BASE_COMMANDS,
  imageContextFiles,
  imageFor,
  imageForSetUp,
  withServerLayer,
} from './container-image'

// The image a container gets, as Studio writes it from the agents set up on
// this computer (docs/design/container-chats.md): a pinned base, one layer per
// agent in a fixed order, pinned npm versions, scripts outside the home.

/** The Claude Code that the installed Agent SDK is paired with, read from its package as npm left it. */
const SDK_CLAUDE_CODE = (
  JSON.parse(readFileSync(join(process.cwd(), 'node_modules/@anthropic-ai/claude-agent-sdk/package.json'), 'utf8')) as {
    claudeCodeVersion: string
  }
).claudeCodeVersion

test('the image’s Claude Code is the one that the Agent SDK is paired with, so the SDK never finds it too old', () => {
  assert.match(SDK_CLAUDE_CODE, /^\d+\.\d+\.\d+$/u)
  const image = imageFor(['claude-code'])
  assert.deepEqual(image.agents, [{ cli: 'claude-code', name: 'Claude Code', version: SDK_CLAUDE_CODE }])
  assert.match(
    image.dockerfile,
    new RegExp(`^RUN npm install -g "@anthropic-ai/claude-code@${SDK_CLAUDE_CODE.replaceAll('.', '\\.')}" `, 'mu'),
  )
})

test('one layer per agent, in a fixed order whatever order they were set up in, after a pinned base', () => {
  const one = imageFor(['codex', 'claude-code'])
  const other = imageFor(['claude-code', 'codex'])
  assert.equal(one.tag, other.tag, 'the same set is the same image')
  assert.match(one.tag, /^sprintengine-studio-agent:[a-f0-9]{12}$/u)
  assert.match(one.dockerfile, /^FROM node:22-bookworm-slim@sha256:[a-f0-9]{64}$/mu)
  const layers = one.dockerfile.split('\n').filter((line) => line.startsWith('RUN npm install -g'))
  assert.deepEqual(layers, [
    `RUN npm install -g "@anthropic-ai/claude-code@${SDK_CLAUDE_CODE}" && npm cache clean --force`,
    'RUN npm install -g "@openai/codex@0.169.0" && npm cache clean --force',
  ])
  assert.deepEqual(
    one.agents.map((agent) => `${agent.name} ${agent.version}`),
    [`Claude Code ${SDK_CLAUDE_CODE}`, 'Codex 0.169.0'],
  )
  // A changed set is another image; the base it starts from is the same.
  const more = imageFor(['codex', 'claude-code', 'grok'])
  assert.notEqual(more.tag, one.tag)
  assert.ok(more.dockerfile.startsWith(one.dockerfile.split('RUN npm install -g')[0]!))
})

test('the GitHub CLI is checked against its published digest, and nothing secret is built in', () => {
  const { dockerfile } = imageFor(['claude-code'])
  assert.match(dockerfile, /sha256sum -c -/u)
  assert.match(dockerfile, /gh_2\.83\.1_linux_\$arch\.tar\.gz/u)
  assert.doesNotMatch(dockerfile, /TOKEN|API_KEY|\.credentials/u)
  // Where the logins volume mounts belongs to the agent's user; Studio fills it after each start.
  // So do the repository cache's mount point and the server's folder.
  assert.match(
    dockerfile,
    /^RUN mkdir -p \/studio-logins \/studio-repos \/opt\/sprintengine-studio && chown node:node \/studio-logins \/studio-repos \/opt\/sprintengine-studio$/mu,
  )
})

test('an agent with only an install script gets its newest build, under /opt, and says so', () => {
  const image = imageFor(['cursor', 'kimi-code', 'muse'])
  assert.match(
    image.dockerfile,
    /^RUN mkdir -p \/opt\/cursor && HOME=\/opt\/cursor bash -o pipefail -c 'curl -fsS https:\/\/cursor\.com\/install \| bash' <\/dev\/null && ln -sf \/opt\/cursor\/\.local\/bin\/cursor-agent \/usr\/local\/bin\/cursor-agent && chmod -R a\+rX \/opt\/cursor$/mu,
  )
  assert.match(image.dockerfile, /ln -sf \/opt\/kimi-code\/\.kimi-code\/bin\/kimi \/usr\/local\/bin\/kimi/u)
  assert.match(image.dockerfile, /ln -sf \/opt\/muse\/\.local\/bin\/muse \/usr\/local\/bin\/muse/u)
  assert.deepEqual(
    image.agents.map((agent) => agent.version),
    [
      'the newest when the image was built',
      'the newest when the image was built',
      'the newest when the image was built',
    ],
  )
  assert.deepEqual(image.refused, [])
})

test('an agent set up in Studio is found by the command it runs, and one with no Linux build is said', () => {
  assert.equal(containerAgentFor('claude'), 'claude-code')
  assert.equal(containerAgentFor('cursor-agent'), 'cursor')
  assert.equal(containerAgentFor('kimi'), 'kimi-code')
  assert.equal(containerAgentFor('some-desktop-only-agent'), null)
  // A plain shell agent needs nothing installed.
  assert.ok(IMAGE_BASE_COMMANDS.has('sh'))
  const image = imageFor(['codex'], ['Desktop Agent'])
  assert.deepEqual(image.refused, [
    {
      cli: 'Desktop Agent',
      why: 'Desktop Agent has no Linux build BuildDog can install, so a container cannot run it.',
    },
  ])
})

test('the agents set up in Studio, by the command each runs: shared commands once, a shell skipped, the unknown named', () => {
  const entries = [
    { id: 'claude-code', displayName: 'Claude Code', binary: 'claude' },
    { id: 'kimi-claude', displayName: 'Kimi on Claude Code', binary: 'claude' },
    { id: 'zai', displayName: 'Z.ai', binary: 'claude' },
    { id: 'generic-shell', displayName: 'Generic Shell', binary: 'sh' },
    { id: 'desktop-only', displayName: 'Desktop Agent', binary: 'desktop-agent' },
    { id: 'codex', displayName: 'Codex', binary: 'codex' },
    // A chat provider with no command of its own is not an agent to install.
    { id: 'claude-agent', displayName: 'Claude', binary: null },
  ]
  const image = imageForSetUp(entries, {
    'claude-code': { installed: false },
    'kimi-claude': { installed: true },
    zai: { installed: true },
    'generic-shell': { installed: true },
    'desktop-only': { installed: true },
    codex: { installed: false },
  })
  assert.deepEqual(
    image.agents.map((agent) => agent.cli),
    ['claude-code'],
  )
  assert.deepEqual(
    image.refused.map((each) => each.cli),
    ['Desktop Agent'],
  )
  // A check that gave no answer is not "not set up": no image of a guess.
  assert.throws(
    () => imageForSetUp(entries, { 'claude-code': { installed: true } }),
    /could not tell whether Kimi on Claude Code, Z\.ai, Generic Shell, Desktop Agent, Codex are set up/u,
  )
})

const SERVER = { version: '0.4.0', digest: 'ab'.repeat(32) }

test("BuildDog's server is the image's last layers, Node before the server, and its version and payload name the tag", () => {
  const image = imageFor(['claude-code', 'codex'], [], SERVER)
  assert.deepEqual(image.server, SERVER)
  const steps = image.dockerfile.split('\n').filter((line) => /^(FROM|RUN|COPY|USER|CMD) /u.test(line))
  // The agents' layers first, then Node, then the server, then the server's check: an app update
  // changes only the server's tree, so it rebuilds only what follows the agents.
  const at = (pattern: RegExp) => steps.findIndex((line) => pattern.test(line))
  assert.ok(at(/npm install -g "@openai\/codex/u) < at(/^COPY .*runtime\/node-/u))
  assert.ok(at(/^COPY .*runtime\/node-/u) < at(/^COPY .*server-0\.4\.0\//u))
  assert.deepEqual(steps.slice(-3), [
    'COPY --chown=node:node runtime/node-v24.21.0/ /opt/sprintengine-studio/runtime/node-v24.21.0/',
    'COPY --chown=node:node server-0.4.0/ /opt/sprintengine-studio/server-0.4.0/',
    `RUN out="$(/opt/sprintengine-studio/runtime/node-v24.21.0/bin/node /opt/sprintengine-studio/server-0.4.0/server.cjs --version)" && [ "$out" = '0.4.0' ]`,
  ])
  // Everything before the server's layers is the image without it.
  const without = imageFor(['claude-code', 'codex'])
  assert.ok(image.dockerfile.startsWith(without.dockerfile))
  // The tag moves with the server's version and with its payload, and with nothing else of it.
  assert.notEqual(image.tag, without.tag)
  assert.notEqual(imageFor(['claude-code', 'codex'], [], { ...SERVER, version: '0.4.1' }).tag, image.tag)
  assert.notEqual(imageFor(['claude-code', 'codex'], [], { ...SERVER, digest: 'cd'.repeat(32) }).tag, image.tag)
  assert.equal(imageFor(['codex', 'claude-code'], [], { ...SERVER }).tag, image.tag)
  assert.equal(withServerLayer(without, SERVER).tag, image.tag)
  // Names spelled into the Dockerfile are BuildDog's and checked.
  assert.throws(() => imageFor([], [], { version: '0.4.0; id', digest: SERVER.digest }))
  assert.throws(() => imageFor([], [], { version: '0.4.0', digest: 'not hex' }))
})

test("the build's context adds the Dockerfile and the install's markers to the SSH install's archive", () => {
  const image = imageFor([], [], SERVER)
  const files = imageContextFiles(image, 'ef'.repeat(32))
  assert.deepEqual(
    files.map((file) => [file.path, file.data.toString('utf8')]),
    [
      ['Dockerfile', image.dockerfile],
      ['runtime/node-v24.21.0/.ready', 'ef'.repeat(32)],
      ['server-0.4.0/.ready', SERVER.digest],
    ],
  )
  assert.throws(() => imageContextFiles(imageFor([]), 'ef'.repeat(32)))
})
