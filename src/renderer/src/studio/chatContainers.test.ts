import assert from 'node:assert/strict'
import { test } from 'vitest'

import type { EnvironmentEntry } from '../../../shared/environments'
import { environmentReachOf, environmentReachWords } from '../hooks/useEnvironmentReach'
import { chatContainerOfRoute, installAgentInChatContainer, readyEnvironmentForSend } from './chatContainers'
import { readinessLabel } from '../components/panels/agentChat/chatStates'

// A chat's own container as a window meets it: a message starts one that
// rests, and the chat's tray says it is stopped, then starting.

const entry = (chatContainer: EnvironmentEntry['chatContainer'], state: 'up' | 'connecting' | 'unknown') =>
  ({
    environmentId: null,
    displayName: 'Container on this Mac',
    routes: [{ kind: 'ssh', machine: 'abcdef0123456789' }],
    machine: { kind: 'ssh', host: 'builddog-abcdef0123456789' },
    descriptor: null,
    connection: { state, detail: null, lastReachedAt: null },
    compatibility: 'unknown',
    ...(chatContainer ? { chatContainer } : {}),
  }) as EnvironmentEntry

test('a route reaches a chat’s container only where the list marks one', () => {
  assert.deepEqual(chatContainerOfRoute('ssh:abcdef0123456789', [entry({ stopped: true }, 'unknown')]), {
    machine: 'abcdef0123456789',
    stopped: true,
  })
  assert.equal(chatContainerOfRoute('ssh:abcdef0123456789', [entry(undefined, 'up')]), null)
  assert.equal(chatContainerOfRoute('local', [entry({ stopped: true }, 'unknown')]), null)
})

test('the tray says a chat’s container is stopped, then starting, and nothing once it answers', () => {
  const stopped = environmentReachOf([entry({ stopped: true }, 'unknown')], 'ssh:abcdef0123456789', 'x')
  assert.equal(stopped?.kind, 'container-stopped')
  assert.match(
    environmentReachWords(stopped, true, 'x') ?? '',
    /This chat's container is stopped while you're not using it\. Send a/u,
  )
  const starting = environmentReachOf([entry({ stopped: false }, 'connecting')], 'ssh:abcdef0123456789', 'x')
  assert.match(environmentReachWords(starting, true, 'x') ?? '', /^Starting this chat's container/u)
  assert.equal(environmentReachWords(starting, false, 'x'), null)
})

test('a send to a chat whose container rests starts it first, and says so in words when it does not start', async () => {
  const started: string[] = []
  const api = {
    containerStart: async (id: string) => {
      started.push(id)
      return started.length > 1
        ? { ok: false as const, message: 'Docker is not running on this Mac.' }
        : { ok: true as const }
    },
  }
  await readyEnvironmentForSend('ssh:abcdef0123456789', api, [entry({ stopped: false }, 'up')])
  assert.deepEqual(started, [], 'one that runs is not started')
  await readyEnvironmentForSend('ssh:abcdef0123456789', api, [entry({ stopped: true }, 'unknown')])
  assert.deepEqual(started, ['abcdef0123456789'])
  await assert.rejects(
    readyEnvironmentForSend('ssh:abcdef0123456789', api, [entry({ stopped: true }, 'unknown')]),
    /Docker is not running/u,
  )
})

test('a second agent on another CLI in a chat’s container is installed there first; any other chat has no such install', async () => {
  const asked: Array<[string, string]> = []
  const api = {
    containerInstallAgent: async (id: string, cli: string) => {
      asked.push([id, cli])
      return cli === 'codex' ? { ok: true as const } : { ok: false as const, message: 'Couldn’t install Grok.' }
    },
  }
  const containers = [entry({ stopped: false }, 'up')]
  assert.deepEqual(await installAgentInChatContainer('ssh:abcdef0123456789', 'codex', api, containers), { ok: true })
  assert.deepEqual(await installAgentInChatContainer('ssh:abcdef0123456789', 'grok', api, containers), {
    ok: false,
    message: 'Couldn’t install Grok.',
  })
  assert.equal(await installAgentInChatContainer('ssh:abcdef0123456789', 'codex', api, [entry(undefined, 'up')]), null)
  assert.deepEqual(asked, [
    ['abcdef0123456789', 'codex'],
    ['abcdef0123456789', 'grok'],
  ])
  // The chat says what it is doing meanwhile.
  assert.equal(
    readinessLabel({ kind: 'installing-agent', name: 'Codex' }),
    "Installing Codex for this chat's container…",
  )
})
