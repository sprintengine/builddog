import assert from 'node:assert/strict'
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'vitest'

import { CHAT_HOME_SEEDS, CHAT_LOGINS_ENV, LOGINS_ENV } from '../../main/environments/container/container-logins'
import type { AgentConfigContext } from '../platform/agent-config-dirs'
import { createContainerSetupReceiver, readDesktopAgentSetups, wireAgentSetup } from './container-setups'

// A desktop and a container, each with a home under a temporary folder. The
// container's agents are pointed by their variables into a folder that stands
// for its volume of sign-ins, as a real container's are into the volume.

function place() {
  const root = mkdtempSync(join(tmpdir(), 'container-setups-'))
  const desktopHome = join(root, 'desktop', 'home')
  const containerHome = join(root, 'container', 'home')
  const logins = join(root, 'logins')
  mkdirSync(desktopHome, { recursive: true })
  mkdirSync(containerHome, { recursive: true })
  const desktop: AgentConfigContext = { home: desktopHome, env: {}, platform: process.platform, setup: 'builddog' }
  const container: AgentConfigContext = {
    home: containerHome,
    env: {
      CLAUDE_CONFIG_DIR: join(logins, 'claude'),
      CODEX_HOME: join(logins, 'codex'),
      GROK_HOME: join(logins, 'grok'),
      XDG_CONFIG_HOME: join(logins, 'config'),
    },
    platform: process.platform,
  }
  return { desktop, container, logins, claude: join(desktopHome, '.builddog', 'agents', 'claude') }
}

function write(path: string, text: string): void {
  mkdirSync(join(path, '..'), { recursive: true })
  writeFileSync(path, text)
}

async function send(
  from: AgentConfigContext,
  to: AgentConfigContext,
): Promise<{ applied: string[]; failed: unknown[] } | null> {
  const { setups } = await readDesktopAgentSetups(from)
  const receiver = createContainerSetupReceiver({ context: () => to, inContainer: true })
  assert.ok(receiver)
  const upload = { home: from.home, setups: setups.map(wireAgentSetup) }
  return receiver.receive(Buffer.from(JSON.stringify(upload), 'utf8'))
}

test('the desktop’s setup lands in the folders in the volume, beside the logins, which stay', async () => {
  const { desktop, container, logins, claude } = place()
  write(join(claude, 'CLAUDE.md'), '# Desktop instructions\n')
  write(join(claude, 'skills', 'review', 'SKILL.md'), 'Review well.\n')
  write(join(claude, '.claude.json'), JSON.stringify({ mcpServers: { docs: { command: 'docs-mcp' } } }))
  write(join(desktop.home, '.builddog', 'agents', 'codex', 'AGENTS.md'), 'Codex instructions\n')
  // What the container's volume already holds: Claude's login, its first-run answers, and Codex's login.
  write(join(logins, 'claude', '.credentials.json'), '{"token":"kept"}')
  write(
    join(logins, 'claude', '.claude.json'),
    JSON.stringify({ hasCompletedOnboarding: true, oauthAccount: { a: 1 } }),
  )
  write(join(logins, 'codex', 'auth.json'), '{"key":"kept"}')

  const answer = await send(desktop, container)
  assert.deepEqual(answer?.applied.sort(), ['setup:claude-code', 'setup:codex'])
  assert.equal(readFileSync(join(logins, 'claude', 'CLAUDE.md'), 'utf8'), '# Desktop instructions\n')
  assert.equal(readFileSync(join(logins, 'claude', 'skills', 'review', 'SKILL.md'), 'utf8'), 'Review well.\n')
  assert.equal(readFileSync(join(logins, 'codex', 'AGENTS.md'), 'utf8'), 'Codex instructions\n')
  assert.equal(readFileSync(join(logins, 'claude', '.credentials.json'), 'utf8'), '{"token":"kept"}')
  assert.equal(readFileSync(join(logins, 'codex', 'auth.json'), 'utf8'), '{"key":"kept"}')
  const state = JSON.parse(readFileSync(join(logins, 'claude', '.claude.json'), 'utf8')) as Record<string, unknown>
  assert.deepEqual(state.oauthAccount, { a: 1 })
  assert.equal(state.hasCompletedOnboarding, true)
  assert.deepEqual(state.mcpServers, { docs: { command: 'docs-mcp' } })
  // Nothing went into a BuildDog folder in the container's home, which its agents do not read.
  assert.equal(existsSync(join(container.home, '.builddog')), false)
})

test("the desktop's setup lands in the folders of a chat container's own home, and Claude's first-run answers stay", async () => {
  const { desktop, container, logins, claude } = place()
  const home = container.home
  const chat: AgentConfigContext = {
    ...container,
    env: { ...CHAT_LOGINS_ENV, CLAUDE_CONFIG_DIR: join(home, '.claude') },
  }
  write(join(claude, 'CLAUDE.md'), '# Desktop instructions\n')
  write(join(claude, '.claude.json'), JSON.stringify({ mcpServers: { docs: { command: 'docs-mcp' } } }))
  write(join(desktop.home, '.builddog', 'agents', 'codex', 'AGENTS.md'), 'Codex instructions\n')
  write(join(home, '.claude', '.claude.json'), CHAT_HOME_SEEDS['.claude/.claude.json']!)
  // Codex's login is a link into the shared volume.
  write(join(logins, 'codex', 'auth.json'), '{"key":"kept"}')
  mkdirSync(join(home, '.codex'), { recursive: true })
  symlinkSync(join(logins, 'codex', 'auth.json'), join(home, '.codex', 'auth.json'))

  const answer = await send(desktop, chat)
  assert.deepEqual(answer?.applied.sort(), ['setup:claude-code', 'setup:codex'])
  assert.equal(readFileSync(join(home, '.claude', 'CLAUDE.md'), 'utf8'), '# Desktop instructions\n')
  assert.equal(readFileSync(join(home, '.codex', 'AGENTS.md'), 'utf8'), 'Codex instructions\n')
  const state = JSON.parse(readFileSync(join(home, '.claude', '.claude.json'), 'utf8')) as Record<string, unknown>
  assert.equal(state.hasCompletedOnboarding, true)
  assert.deepEqual(state.mcpServers, { docs: { command: 'docs-mcp' } })
  assert.equal(readlinkSync(join(home, '.codex', 'auth.json')), join(logins, 'codex', 'auth.json'))
  // Nothing of the setup is in the volume that other containers read.
  assert.deepEqual(readdirSync(logins), ['codex'])
  assert.deepEqual(readdirSync(join(logins, 'codex')), ['auth.json'])
})

test('a hook that runs a script from the desktop’s setup runs it from the folder in the container', async () => {
  const { desktop, container, logins, claude } = place()
  const settings = {
    hooks: {
      Stop: [
        {
          hooks: [
            { type: 'command', command: '~/.builddog/agents/claude/hooks/done.sh' },
            { type: 'command', command: `${claude}/hooks/full.sh` },
            { type: 'command', command: `bash ${desktop.home}/bin/other.sh` },
          ],
        },
      ],
    },
  }
  write(join(claude, 'settings.json'), JSON.stringify(settings))
  write(join(claude, 'hooks', 'done.sh'), '#!/bin/sh\n')

  await send(desktop, container)
  const written = readFileSync(join(logins, 'claude', 'settings.json'), 'utf8')
  const folder = join(logins, 'claude')
  assert.ok(written.includes(`${folder}/hooks/done.sh`), written)
  assert.ok(written.includes(`${folder}/hooks/full.sh`), written)
  // Any other path in the desktop's home is written in the container's home, as sync does.
  assert.ok(written.includes(`bash ${container.home}/bin/other.sh`), written)
  assert.ok(existsSync(join(folder, 'hooks', 'done.sh')))
})

test('a desktop in global mode sends nothing, and an empty setup is not sent', async () => {
  const { desktop, claude } = place()
  write(join(claude, 'CLAUDE.md'), 'Instructions\n')
  assert.deepEqual((await readDesktopAgentSetups({ ...desktop, setup: 'global' })).setups, [])
  const read = await readDesktopAgentSetups(desktop)
  assert.deepEqual(
    read.setups.map((setup) => setup.item),
    ['setup:claude-code'],
  )
  assert.match(read.setups[0]!.checksum, /^[0-9a-f]{64}$/u)
})

test('only a server in a container that BuildDog made takes the setups, and it refuses what is not one', async () => {
  const { container } = place()
  assert.equal(createContainerSetupReceiver({ context: () => container }), null)
  const real = { ...container, env: { ...LOGINS_ENV } }
  assert.ok(createContainerSetupReceiver({ context: () => real }))
  const receiver = createContainerSetupReceiver({ context: () => container, inContainer: true })
  assert.equal(await receiver?.receive(Buffer.from('not json')), null)
  assert.equal(await receiver?.receive(Buffer.from(JSON.stringify({ home: '/Users/dev', setups: [{}] }))), null)
})

test('a setup whose files are links into a dotfiles folder reaches the container as what they lead to', async () => {
  const { desktop, container, logins, claude } = place()
  const dotfiles = join(desktop.home, 'dotfiles')
  write(join(dotfiles, 'CLAUDE.md'), '# From dotfiles\n')
  write(join(dotfiles, 'skills', 'review', 'SKILL.md'), 'Review well.\n')
  write(join(dotfiles, 'commands', 'ship.md'), 'Ship it.\n')
  mkdirSync(join(claude, 'commands'), { recursive: true })
  symlinkSync(join(dotfiles, 'CLAUDE.md'), join(claude, 'CLAUDE.md'))
  symlinkSync(join(dotfiles, 'skills'), join(claude, 'skills'))
  symlinkSync(join(dotfiles, 'commands', 'ship.md'), join(claude, 'commands', 'ship.md'))
  symlinkSync(join(dotfiles, 'gone.md'), join(claude, 'commands', 'gone.md'))

  const [read] = (await readDesktopAgentSetups(desktop)).setups
  // Only the link that leads nowhere is still a link.
  assert.deepEqual(read?.links, ['commands/gone.md'])
  await send(desktop, container)
  assert.equal(readFileSync(join(logins, 'claude', 'CLAUDE.md'), 'utf8'), '# From dotfiles\n')
  assert.equal(readFileSync(join(logins, 'claude', 'skills', 'review', 'SKILL.md'), 'utf8'), 'Review well.\n')
  assert.equal(readFileSync(join(logins, 'claude', 'commands', 'ship.md'), 'utf8'), 'Ship it.\n')
})
