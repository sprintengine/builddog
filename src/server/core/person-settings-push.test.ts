import assert from 'node:assert/strict'
import { test } from 'vitest'

import type { StudioClient } from '../../../packages/client-runtime/src/public'
import type { PersonSettings, UsageLimitResumeState } from '../../../packages/studio-protocol/src/public'
import {
  STUDIO_AGENT_SETTINGS_CAPABILITY,
  STUDIO_CHAT_STORES_CAPABILITY,
} from '../../../packages/studio-protocol/src/handshake'
import { createPersonSettingsPush } from './person-settings-push'

// The desktop hands the person's settings to each server that it owns: on
// connect, again on each change, never the same thing twice, again after a
// push that failed, and not to a server whose connection has closed. A chat's
// "Always resume at reset" on such a server turns the desktop's own switch on.

type Sent = { route: string; settings: PersonSettings }

function settings(autoCompactChats: boolean | null, usageLimitAutoResume = false): PersonSettings {
  return {
    launch: {
      lastSelectedCli: null,
      lastAgentSpawnPermissionPreset: null,
      cliPermissionPresets: {},
      cliPermissionModes: {},
      worktreeBranchPrefix: null,
      autoCompactChats,
      speech: null,
    },
    cliModels: {},
    textGeneration: { enabled: true, engine: null, writingStyle: { mode: 'repository', instructions: '' } },
    usageLimitAutoResume,
  }
}

function fakeOwner(route: string, sent: Sent[], options: { fail?: () => boolean } = {}) {
  let resolveClosed: () => void = () => undefined
  const closed = new Promise<void>((resolve) => (resolveClosed = resolve))
  let resumes: ((state: UsageLimitResumeState) => void) | null = null
  const client = {
    state: 'open' as StudioClient['state'],
    closed,
    supports: (capability: string) =>
      capability === STUDIO_AGENT_SETTINGS_CAPABILITY || capability === STUDIO_CHAT_STORES_CAPABILITY,
    request: async (method: string, params: { settings: PersonSettings }) => {
      assert.equal(method, 'personSettings.apply')
      if (options.fail?.()) throw new Error('the server went away')
      sent.push({ route, settings: params.settings })
      return {}
    },
    subscribe: (topic: string, _params: unknown, listener: { onPayload(state: UsageLimitResumeState): void }) => {
      assert.equal(topic, 'usageLimitResumes.changed')
      resumes = (state) => listener.onPayload(state)
      return () => (resumes = null)
    },
  }
  return {
    client: client as unknown as StudioClient,
    close() {
      client.state = 'closed'
      resolveClosed()
    },
    saysAutoResume(on: boolean, turnedOnHere = false) {
      resumes?.({ autoResume: on, ...(turnedOnHere ? { turnedOnHere } : {}), notices: [] })
    },
  }
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 0))

function desktop() {
  let current = settings(null)
  let autoResume = false
  const listeners = new Set<() => void>()
  const set = (next: PersonSettings) => {
    current = next
    for (const listener of listeners) listener()
  }
  const push = createPersonSettingsPush({
    settingsFor: () => current,
    onChanged: (listener) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    autoResume: {
      get: () => autoResume,
      turnOn: () => {
        autoResume = true
        set({ ...current, usageLimitAutoResume: true })
      },
    },
  })
  return { push, set, autoResume: () => autoResume }
}

test('a server is told on connect and on each change, and nothing that it holds already', async () => {
  const sent: Sent[] = []
  const { push, set } = desktop()
  const wsl = fakeOwner('wsl:Ubuntu', sent)
  push.follow('wsl:Ubuntu', wsl.client)
  await settle()
  assert.deepEqual(
    sent.map((entry) => [entry.route, entry.settings.launch.autoCompactChats]),
    [['wsl:Ubuntu', null]],
  )

  const ssh = fakeOwner('ssh:build-box', sent)
  push.follow('ssh:build-box', ssh.client)
  await settle()
  set(settings(true))
  await settle()
  assert.deepEqual(
    sent.map((entry) => [entry.route, entry.settings.launch.autoCompactChats]),
    [
      ['wsl:Ubuntu', null],
      ['ssh:build-box', null],
      ['wsl:Ubuntu', true],
      ['ssh:build-box', true],
    ],
  )

  // A change elsewhere in the same stores sends nothing.
  set(settings(true))
  await settle()
  assert.equal(sent.length, 4)

  // A server whose connection closed is told nothing more; one that connects again is told at once.
  wsl.close()
  await settle()
  set(settings(false))
  await settle()
  assert.deepEqual(
    sent.slice(4).map((entry) => entry.route),
    ['ssh:build-box'],
  )
  const again = fakeOwner('wsl:Ubuntu', sent)
  push.follow('wsl:Ubuntu', again.client)
  await settle()
  assert.deepEqual(
    sent.slice(5).map((entry) => [entry.route, entry.settings.launch.autoCompactChats]),
    [['wsl:Ubuntu', false]],
  )
  push.dispose()
})

test('a push that failed is sent again with the next change', async () => {
  const sent: Sent[] = []
  const { push, set } = desktop()
  let failing = true
  const owner = fakeOwner('ssh:build-box', sent, { fail: () => failing })
  push.follow('ssh:build-box', owner.client)
  await settle()
  assert.equal(sent.length, 0)
  failing = false
  set(settings(null))
  await settle()
  assert.equal(sent.length, 1, 'the same settings, sent again because the first push failed')
  push.dispose()
})

test('nothing is sent before the desktop has read its own settings', async () => {
  const sent: Sent[] = []
  let read: () => void = () => undefined
  const push = createPersonSettingsPush({
    settingsFor: () => settings(true),
    onChanged: () => () => undefined,
    ready: new Promise<void>((resolve) => (read = resolve)),
    autoResume: { get: () => false, turnOn: () => undefined },
  })
  push.follow('ssh:build-box', fakeOwner('ssh:build-box', sent).client)
  await settle()
  assert.equal(sent.length, 0)
  read()
  await settle()
  assert.equal(sent.length, 1)
  push.dispose()
})

test("a chat's Always resume on a server turns the desktop's own switch on, which then goes to every server", async () => {
  const sent: Sent[] = []
  const { push, autoResume } = desktop()
  const wsl = fakeOwner('wsl:Ubuntu', sent)
  const ssh = fakeOwner('ssh:build-box', sent)
  push.follow('wsl:Ubuntu', wsl.client)
  push.follow('ssh:build-box', ssh.client)
  await settle()

  // Its own push of "off" landing is not read back as anything.
  wsl.saysAutoResume(false)
  assert.equal(autoResume(), false)

  // Nor is a switch that another desktop handed to the same server.
  wsl.saysAutoResume(true)
  assert.equal(autoResume(), false)

  wsl.saysAutoResume(true, true)
  assert.equal(autoResume(), true)
  await settle()
  assert.deepEqual(
    sent.slice(2).map((entry) => [entry.route, entry.settings.usageLimitAutoResume]),
    [
      ['wsl:Ubuntu', true],
      ['ssh:build-box', true],
    ],
  )
  push.dispose()
})
