import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { mkdir, mkdtemp, realpath, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, test } from 'vitest'

import { connect, type StudioClient } from '../../../packages/client-runtime/src/public'
import { personSettingsFor } from '../../shared/person-settings'
import { getTerminalEnv } from '../../main/terminal-launch'
import { createNodeStudioPlatform, resetStudioPlatform } from '../platform/platform'
import { createStudioCore, type StudioCore } from './studio-core'
import { createStudioGateway } from './studio-gateway'
import { createStudioRpc } from './studio-rpc'

// Two real BuildDog cores in this process: a desktop's, and a server's that
// the desktop owns, as a WSL distribution's is. The desktop follows the
// server on an owner connection over the server's own Studio RPC, as its core
// follows a distribution it has connected to (the WSL supervisor itself is
// Windows only, so the test hands the push that connection by hand). What a
// person sets on the desktop then reaches the server's own stores, which the
// server's chats read: auto compact, the branch prefix, and the
// distribution's own CLI command and environment. A chat's "Always resume at
// reset" there turns the desktop's switch on. The server's rest sweep is told
// which of its chats the desktop's windows have in front.

let scratch = ''
let savedHome: string | undefined
const stops: Array<() => unknown> = []

beforeAll(async () => {
  scratch = await realpath(await mkdtemp(join(tmpdir(), 'se-person-settings-')))
  savedHome = process.env.HOME
  process.env.HOME = join(scratch, 'home')
  await mkdir(process.env.HOME, { recursive: true })
})
afterAll(async () => {
  for (const stop of stops.reverse()) await Promise.resolve(stop()).catch(() => undefined)
  if (savedHome === undefined) delete process.env.HOME
  else process.env.HOME = savedHome
  resetStudioPlatform()
  if (scratch) await rm(scratch, { recursive: true, force: true })
})

function core(name: string, role: 'desktop' | 'server'): StudioCore {
  const made = createStudioCore(
    createNodeStudioPlatform({ dataDir: join(scratch, name), packaged: false, version: '0.0.0-test' }),
    { role },
  )
  stops.push(() => made.shutdown?.())
  return made
}

async function until<T>(read: () => T | null | undefined | false, what: string, ms = 5_000): Promise<T> {
  const deadline = Date.now() + ms
  for (;;) {
    const value = read()
    if (value) return value
    if (Date.now() > deadline) throw new Error(`Timed out waiting for ${what}`)
    await new Promise((resolve) => setTimeout(resolve, 20))
  }
}

test('what the person sets on the desktop reaches a server that it owns, and Always resume comes back', async () => {
  const desktop = core('desktop', 'desktop')
  const server = core('server', 'server')
  const gateway = createStudioGateway(server)
  const rpc = createStudioRpc(server, gateway)
  stops.unshift(() => rpc.stop())
  const owner: StudioClient = await connect({
    transport: rpc.shellTransport(),
    client: { name: 'BuildDog desktop', kind: 'desktop' },
    heartbeat: false,
  })
  stops.unshift(() => owner.close())
  assert.ok(desktop.personSettingsPush, "a desktop's core pushes the person's settings")
  assert.equal(server.personSettings !== null, true, "any other server's core takes them")

  desktop.agentLaunchSettings.update(
    {
      autoCompactChats: true,
      hosts: {
        'wsl:Ubuntu': {
          enabled: true,
          cliCommands: { 'claude-code': '/home/dev/.local/bin/claude' },
          env: { EXAMPLE_PROXY: 'http://proxy.example.com:8080' },
        },
      },
    },
    'ui',
  )
  const listsChanged: string[] = []
  stops.push(gateway.onListChanged(({ what }) => listsChanged.push(what)))
  // The server's rest sweep is told which of its chats the desktop's windows have in front.
  const shown: Array<readonly string[]> = []
  const setShownElsewhere = server.settlement.setShownElsewhere
  server.settlement.setShownElsewhere = (sender, ids) => {
    shown.push(ids)
    setShownElsewhere(sender, ids)
  }
  assert.ok(desktop.followOwnedServer)
  desktop.followOwnedServer('wsl:Ubuntu', owner)
  await until(() => shown.length > 0, 'the chats on screen on the server')
  assert.deepEqual(shown, [[]])

  await until(() => server.agentLaunchSettings.get().autoCompactChats === true, 'auto compact on the server')
  // Its chats' rows say whether each compacts by itself, so a window is told to read them again.
  await until(() => listsChanged.includes('conversations'), 'the chat list to be read again')
  const settings = server.agentLaunchSettings.get()
  assert.equal(settings.cliRuntimes['claude-code']?.command, '/home/dev/.local/bin/claude')
  assert.equal(getTerminalEnv()['EXAMPLE_PROXY'], 'http://proxy.example.com:8080')

  // The first push waited for the desktop to read its own resumes, so the switch turned off now is the person's.
  desktop.usageLimitResumes.update({ kind: 'auto', enabled: false })
  await until(() => server.usageLimitResumes.state().autoResume === false, 'the resume switch off on the server')
  // The desktop's own server is not one that takes them.
  assert.equal(desktop.personSettings, null)

  // A change on the desktop goes again.
  desktop.agentLaunchSettings.update({ worktreeBranchPrefix: 'feat' }, 'ui')
  await until(() => server.agentLaunchSettings.get().worktreeBranchPrefix === 'feat', 'the branch prefix on the server')

  // Another desktop that slept since hands the server its old settings, with the
  // switch on. That is nobody's choice to turn it on, so it does not come back.
  const other: StudioClient = await connect({
    transport: rpc.shellTransport(),
    client: { name: 'BuildDog laptop', kind: 'desktop' },
    heartbeat: false,
  })
  stops.unshift(() => other.close())
  await other.request('personSettings.apply', {
    commandId: randomUUID(),
    settings: personSettingsFor(
      {
        launch: desktop.agentLaunchSettings.get(),
        textGeneration: desktop.textGenerationSettings.get(),
        settledChats: null,
        usageLimitAutoResume: true,
        agentSetup: 'builddog',
      },
      'ssh:build-box',
    ),
  })
  await until(() => server.usageLimitResumes.state().autoResume, "the laptop's switch on the server")
  // An answer on the first desktop's connection follows whatever that connection was pushed before it.
  await owner.request('usageLimitResumes.get', {})
  assert.equal(desktop.usageLimitResumes.state().autoResume, false)

  // The server's switch turned on there, as a chat's "Always resume at reset"
  // turns it, turns the desktop's own on.
  await owner.request('usageLimitResumes.setAuto', { commandId: randomUUID(), enabled: true })
  await until(() => desktop.usageLimitResumes.state().autoResume, "the desktop's switch on")
})
