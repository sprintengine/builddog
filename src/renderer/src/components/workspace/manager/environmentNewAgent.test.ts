import assert from 'node:assert/strict'
import { afterEach, test, vi } from 'vitest'

import type { EnvironmentChatCreated, EnvironmentChatLaunch } from '../../../studio/environmentDiscovery'
import type { EnvironmentTarget } from '../../../studio/environmentStudio'
import type { ShowToastInput } from '../../../store/toastStore'
import type { PendingComposerSend } from '../../panels/agentChat/draftStore'
import type { RemoteNewChatLaunch } from '../agentComposer/NewAgentPanel'
import { storedRecentSetups, type ChatSetup } from '../agentComposer/recentSetups'
import { startEnvironmentNewAgent } from './environmentNewAgent'

// "+" ▸ New agent beside another machine's chat: made in that chat, on that
// machine. The machine's answer is simulated.

const MACHINE_ID = '3c2b1a09-8f7e-4d6c-9b5a-4f3e2d1c0b9a'
const PICTURE = { id: 'img-1', name: 'a.png', mediaType: 'image/png', byteLength: 8, dataBase64: 'iVBORw0KGgo=' }

const launchOn = (route: string): RemoteNewChatLaunch => ({
  route,
  machineName: 'build-box',
  remoteWorkspaceId: 'ws-chat',
  remoteWorkspaceName: 'app',
  remoteWorkspaceRoot: '/home/dev/app',
  prompt: 'Review the parser',
  cli: 'codex',
  cliModel: 'gpt-5',
  effort: 'high',
  fast: true,
  permissionPreset: 'auto',
  branch: 'main',
  remoteRepository: null,
  images: [PICTURE],
  files: ['/Users/dev/notes.md'],
  skills: ['changelog'],
})

async function start(route: string, answer: EnvironmentChatCreated) {
  const asked: Array<{ target: EnvironmentTarget; launch: EnvironmentChatLaunch }> = []
  const placed: string[] = []
  const toasts: ShowToastInput[] = []
  const given: Array<{ address: string; agentId: string; send: PendingComposerSend }> = []
  await startEnvironmentNewAgent(launchOn(route), {
    create: async (target, launch) => {
      asked.push({ target, launch })
      return answer
    },
    placeTab: (agentId) => void placed.push(agentId),
    refused: () => 'tab',
    giveBack: (address, agentId, send) => void given.push({ address, agentId, send }),
    toast: (toast) => void toasts.push(toast),
  })
  return { asked, placed, toasts, given }
}

const made = {
  ok: true as const,
  environmentId: MACHINE_ID,
  workspaceId: 'ws-chat',
  agentId: 'agent-codex-1',
  title: 'Heron',
  providerId: 'codex',
  modelId: 'gpt-5',
}

test('the agent is asked for in the chat, on the server of whatever kind of machine holds it', async () => {
  for (const route of ['wsl:Ubuntu', 'ssh:ssh-1', 'tailnet:c1']) {
    const { asked, placed, toasts } = await start(route, made)
    assert.equal(asked.length, 1)
    assert.equal(asked[0]!.target.route, route)
    assert.deepEqual(asked[0]!.launch, {
      workspaceId: 'ws-chat',
      joinsChat: true,
      cli: 'codex',
      prompt: 'Review the parser',
      cliModel: 'gpt-5',
      permissionPreset: 'auto',
      effort: 'high',
      fast: true,
      images: [PICTURE],
      files: ['/Users/dev/notes.md'],
      skills: ['changelog'],
    })
    assert.deepEqual(placed, ['agent-codex-1'])
    assert.deepEqual(toasts, [])
  }
})

test('a refusal says why and leaves the New agent tab as it is', async () => {
  const { placed, toasts, given } = await start('ssh:ssh-1', {
    ok: false,
    code: 'no',
    message: 'Codex is not installed.',
  })
  assert.deepEqual(placed, [])
  assert.deepEqual(given, [])
  assert.equal(toasts[0]?.title, 'Couldn’t start an agent on build-box')
  assert.equal(toasts[0]?.description, 'Codex is not installed.')
})

test('an agent whose first message was not sent opens, with the message handed back to it', async () => {
  const { placed, toasts, given } = await start('ssh:ssh-1', {
    ...made,
    firstMessageFailed: 'That picture is too large.',
  })
  assert.deepEqual(placed, ['agent-codex-1'])
  assert.equal(toasts[0]?.description, 'That picture is too large.')
  assert.equal(given[0]?.address, `${MACHINE_ID}:ws-chat`)
  assert.equal(given[0]?.agentId, 'agent-codex-1')
  assert.equal(given[0]?.send.text, 'Review the parser')
  assert.deepEqual(given[0]?.send.files, ['/Users/dev/notes.md'])
  assert.deepEqual(given[0]?.send.attachments, [PICTURE])
})

afterEach(() => vi.unstubAllGlobals())

/** This computer's storage, which the setups that chats were started with are kept in. */
function stubStorage(): () => ChatSetup[] {
  const kept = new Map<string, string>()
  vi.stubGlobal('window', {
    localStorage: {
      getItem: (key: string) => kept.get(key) ?? null,
      setItem: (key: string, value: string) => void kept.set(key, value),
    },
  })
  return storedRecentSetups
}

test('the setup is remembered once the agent has its message, and not when it was refused', async () => {
  const setups = stubStorage()
  await start('ssh:ssh-1', { ok: false, code: 'no', message: 'Codex is not installed.' })
  await start('ssh:ssh-1', { ...made, firstMessageFailed: 'That picture is too large.' })
  assert.deepEqual(setups(), [])
  await start('ssh:ssh-1', made)
  assert.deepEqual(setups(), [
    { cli: 'codex', model: 'gpt-5', reasoning: 'high', fast: true, preset: 'auto', mode: null },
  ])
})
