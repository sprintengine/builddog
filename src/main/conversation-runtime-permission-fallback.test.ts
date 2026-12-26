import { testChatDatabase } from '../../tests/studio-database'
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, test } from 'vitest'

import { ConversationRuntime } from './conversation-runtime'
import { ACP_PROFILES, createAcpConversationProvider } from './providers/acp-conversation-provider'
import { createConversationGatewayHost } from '../server/core/conversation-host'
import { createConversationLaunchService } from './conversation-launch-service'
import { conversationProviderForCli } from '../shared/conversation-harness'
import { emptyAgentLaunchSettings } from '../shared/launch-settings'
import { copy } from '../shared/copy'
import { AgentFailureError } from './providers/agent-failure-error'
import type { ConversationProviderAdapter, MockAdapterSessionInput } from './providers/conversation-provider-adapter'
import type {
  ConversationEvent,
  ConversationEventType,
  ConversationPermissionPreset,
} from '../shared/conversation-runtime'

// A runtime that will not start under the chat's permission mode is started
// again with no permission setting, and the chat says so. A failure that is
// not the setting's fails as it did.

const runtimes = new Set<ConversationRuntime>()
const roots = new Set<string>()

afterEach(async () => {
  await Promise.all(Array.from(runtimes, (runtime) => runtime.shutdown().catch(() => undefined)))
  runtimes.clear()
  await Promise.all(Array.from(roots, (root) => rm(root, { recursive: true, force: true })))
  roots.clear()
})

function event(input: MockAdapterSessionInput, type: ConversationEventType, payload?: object): ConversationEvent {
  return {
    id: '',
    sessionId: input.sessionId,
    workspaceId: input.workspaceId,
    agentId: input.agentId,
    providerId: input.providerId,
    modelId: input.modelId,
    type,
    createdAt: 0,
    payload: payload as ConversationEvent['payload'],
  }
}

const SIGNED_OUT = { kind: 'auth_expired' as const, retryable: false }

type Refuses = {
  start?: 'flag' | 'flag-then-signed-out' | 'always' | 'marked' | 'final' | 'transient'
  turn?: 'flag' | 'always' | 'after-output' | 'refused-here' | 'transient' | 'marked'
}

/**
 * A provider that refuses to start (its session, or a turn's child) under any
 * mode but `none` ('flag'), under every mode ('always'), fails a turn only
 * after it has replied ('after-output'), or turns the message away itself,
 * before any CLI is asked, under any mode but `none` ('refused-here').
 */
function refusingProvider(refuses: Refuses, hooks: { beforeTurnFails?: () => Promise<void> } = {}) {
  let preset: ConversationPermissionPreset = 'none'
  const presets: ConversationPermissionPreset[] = []
  const starts: Array<ConversationPermissionPreset | undefined> = []
  const turns: Array<ConversationPermissionPreset | undefined> = []
  const refused = (mode: Refuses['turn'] | Refuses['start'], under: ConversationPermissionPreset) =>
    mode === 'always' || (mode === 'flag' && under !== 'none')
  const adapter: ConversationProviderAdapter = {
    id: 'refusing',
    displayName: 'Refusing CLI',
    sessions: 'stateful',
    listModels: () => ['model'],
    startSession: (input) => {
      starts.push(input.permissionPreset)
      preset = input.permissionPreset ?? 'none'
      if (refuses.start === 'flag-then-signed-out' && preset === 'none')
        throw new AgentFailureError('Not signed in.', SIGNED_OUT)
      if (refused(refuses.start, preset) || refuses.start === 'flag-then-signed-out')
        throw new Error("error: unknown option '--permission-mode'")
      // The provider's own refusal of the preset, in words that name no flag.
      if (refuses.start === 'marked' && preset !== 'none')
        throw Object.assign(new Error('Cursor cannot be held to Manual.'), { permissionRefused: true })
      // The provider's refusal of a preset that it cannot honour safely, worded
      // so that it would otherwise read as a refusal of the setting.
      if (refuses.start === 'final' && preset !== 'none')
        throw Object.assign(new Error('The permission mode Manual is not supported by Refusing CLI.'), {
          permissionRefusedFinal: true,
        })
      // A failure that is not the setting's, which only happens not to recur.
      if (refuses.start === 'transient' && starts.length === 1) throw new Error('ACP agent startup timed out.')
      return [event(input, 'session_started'), event(input, 'session_ready')]
    },
    async *sendTurn(input) {
      turns.push(input.permissionPreset)
      yield event(input, 'turn_started', { turnId: input.turnId })
      if (refuses.turn === 'after-output') {
        yield event(input, 'content_delta', { turnId: input.turnId, text: 'half a reply' })
        yield event(input, 'turn_failed', { turnId: input.turnId, reason: 'provider', message: 'lost the network' })
        return
      }
      if (refuses.turn === 'transient' && turns.length === 1) {
        yield event(input, 'turn_failed', {
          turnId: input.turnId,
          reason: 'provider_error',
          message: 'Codex app-server did not start in time.',
        })
        return
      }
      if (refuses.turn === 'refused-here' && preset !== 'none') {
        yield event(input, 'turn_failed', {
          turnId: input.turnId,
          message: "/always-approve would change Refusing CLI's permissions from inside the conversation.",
          refused: true,
        })
        return
      }
      // The provider marks the refusal itself, in words that name no setting
      // (Codex under an organisation's managed requirements).
      if (refuses.turn === 'marked' && preset !== 'none') {
        yield event(input, 'turn_failed', {
          turnId: input.turnId,
          reason: 'provider_error',
          message: 'managed requirements do not allow `:workspace`',
          permissionRefused: true,
        })
        return
      }
      if (refused(refuses.turn, preset)) {
        await hooks.beforeTurnFails?.()
        yield event(input, 'turn_failed', {
          turnId: input.turnId,
          reason: 'provider',
          message: "error: option '--permission-mode <mode>' argument 'acceptEdits' is invalid",
        })
        return
      }
      yield event(input, 'content_delta', { turnId: input.turnId, text: 'hello' })
      yield event(input, 'turn_completed', { turnId: input.turnId })
    },
    resolveApproval: () => [],
    interrupt: () => [],
    stopSession: () => [],
    async setPermissionPreset(input) {
      presets.push(input.permissionPreset)
      preset = input.permissionPreset
      return { ok: true }
    },
  }
  return { adapter, presets, starts, turns }
}

async function start(
  refuses: Refuses,
  permissionPreset: ConversationPermissionPreset,
  hooks?: Parameters<typeof refusingProvider>[1],
) {
  const workspaceRoot = await mkdtemp(join(tmpdir(), 'builddog-permission-fallback-'))
  roots.add(workspaceRoot)
  const provider = refusingProvider(refuses, hooks)
  const runtime = new ConversationRuntime({
    database: testChatDatabase(),
    adapters: [provider.adapter],
    getProviderById: () => undefined,
    secretStore: { getStatus: async () => ({ ok: false, message: 'unused' }) },
  })
  runtimes.add(runtime)
  const events: ConversationEvent[] = []
  runtime.onEvent((next) => events.push(next))
  const started = await runtime.startSession({
    workspaceRoot,
    workspaceId: 'workspace',
    agentId: 'agent',
    providerId: 'refusing',
    modelId: 'model',
    permissionPreset,
  })
  return { runtime, provider, events, started }
}

const notices = (events: ConversationEvent[]) =>
  events.filter((next) => next.type === 'session_updated' && typeof next.payload?.notice === 'string')

test('a turn whose child will not start under the mode is sent again with no flag, and the chat says so', async () => {
  const chat = await start({ turn: 'flag' }, 'manual')
  assert.ok(chat.started.ok)
  const sent = await chat.runtime.sendTurn({ sessionId: chat.started.session.sessionId, message: 'go' })

  assert.ok(sent.ok)
  assert.equal(sent.session.permissionPreset, 'none')
  assert.deepEqual(chat.provider.turns, ['manual', 'none'])
  assert.deepEqual(chat.provider.presets, ['none'])
  assert.equal(
    chat.events.some((next) => next.type === 'turn_failed'),
    false,
    'the failed attempt is not in the chat',
  )
  assert.equal(chat.events.filter((next) => next.type === 'turn_started').length, 1)
  assert.equal(chat.events.filter((next) => next.type === 'content_delta').length, 1)
  const [notice] = notices(chat.events)
  assert.equal(notice?.payload?.permissionPreset, 'none')
  assert.match(
    String(notice?.payload?.notice),
    /^Refusing CLI wouldn’t start in Manual\. For now, Refusing CLI’s own settings decide/,
  )
  assert.match(String(notice?.payload?.notice), /argument 'acceptEdits' is invalid/)
})

test('a turn that the provider marks as a refusal of its mode is sent again with no flag, whatever the words', async () => {
  const chat = await start({ turn: 'marked' }, 'auto')
  assert.ok(chat.started.ok)
  const sent = await chat.runtime.sendTurn({ sessionId: chat.started.session.sessionId, message: 'go' })

  assert.ok(sent.ok)
  assert.equal(sent.session.permissionPreset, 'none')
  assert.deepEqual(chat.provider.turns, ['auto', 'none'])
  assert.equal(
    chat.events.some((next) => next.type === 'turn_failed'),
    false,
  )
  assert.match(String(notices(chat.events)[0]?.payload?.notice), /managed requirements do not allow `:workspace`/)
})

test('a turn that fails with no flag as well keeps its mode and reports the first failure', async () => {
  const chat = await start({ turn: 'always' }, 'auto')
  assert.ok(chat.started.ok)
  const sent = await chat.runtime.sendTurn({ sessionId: chat.started.session.sessionId, message: 'go' })

  assert.ok(sent.ok)
  assert.equal(sent.session.permissionPreset, 'auto')
  assert.deepEqual(chat.provider.presets, ['none', 'auto'])
  const failures = chat.events.filter((next) => next.type === 'turn_failed')
  assert.equal(failures.length, 1)
  assert.match(String(failures[0]?.payload?.message), /acceptEdits/)
  assert.deepEqual(notices(chat.events), [])
})

test('a turn that fails after it has started is not sent again', async () => {
  const chat = await start({ turn: 'after-output' }, 'bypass')
  assert.ok(chat.started.ok)
  await chat.runtime.sendTurn({ sessionId: chat.started.session.sessionId, message: 'go' })

  assert.deepEqual(chat.provider.turns, ['bypass'])
  assert.deepEqual(chat.provider.presets, [])
  assert.equal(chat.events.filter((next) => next.type === 'turn_failed').length, 1)
})

test('a message the runtime turned away itself is not sent again with no flag', async () => {
  // Sent again under Own settings, a command refused for loosening the mode would
  // go through: the guard depends on the mode the retry drops.
  const chat = await start({ turn: 'refused-here' }, 'manual')
  assert.ok(chat.started.ok)
  const sent = await chat.runtime.sendTurn({ sessionId: chat.started.session.sessionId, message: '/always-approve' })

  assert.ok(sent.ok)
  assert.equal(sent.session.permissionPreset, 'manual')
  assert.deepEqual(chat.provider.turns, ['manual'])
  assert.deepEqual(chat.provider.presets, [])
  const failures = chat.events.filter((next) => next.type === 'turn_failed')
  assert.equal(failures.length, 1)
  assert.match(String(failures[0]?.payload?.message), /would change/)
  assert.deepEqual(notices(chat.events), [])
})

test('a mode picked while the turn was starting is kept when that turn fails', async () => {
  let chat: Awaited<ReturnType<typeof start>> | null = null
  let picked: Promise<unknown> | null = null
  chat = await start({ turn: 'always' }, 'bypass', {
    // The person switches to Manual during a slow first start, before it fails.
    beforeTurnFails: async () => {
      if (!chat?.started.ok || picked) return
      picked = chat.runtime.setPermission({ sessionId: chat.started.session.sessionId, permissionPreset: 'manual' })
      await picked
    },
  })
  assert.ok(chat.started.ok)
  const sent = await chat.runtime.sendTurn({ sessionId: chat.started.session.sessionId, message: 'go' })

  assert.ok(sent.ok)
  assert.equal(sent.session.permissionPreset, 'manual', 'not put back to Bypass, nor dropped to Own settings')
  assert.deepEqual(chat.provider.presets, ['manual'])
  assert.deepEqual(chat.provider.turns, ['bypass'])
})

test('a turn that fails for a reason that is not the setting keeps its mode and is not sent again', async () => {
  // Retried under Own settings, a cold start that timed out would likely work the
  // second time, and leave the chat on the CLI's own default for good.
  const chat = await start({ turn: 'transient' }, 'manual')
  assert.ok(chat.started.ok)
  const sent = await chat.runtime.sendTurn({ sessionId: chat.started.session.sessionId, message: 'go' })

  assert.ok(sent.ok)
  assert.equal(sent.session.permissionPreset, 'manual')
  assert.deepEqual(chat.provider.turns, ['manual'])
  assert.deepEqual(chat.provider.presets, [])
  const failures = chat.events.filter((next) => next.type === 'turn_failed')
  assert.equal(failures.length, 1)
  assert.match(String(failures[0]?.payload?.message), /did not start in time/)
  assert.deepEqual(notices(chat.events), [])
})

test('a session that fails to start for a reason that is not the setting reports it and keeps its mode', async () => {
  const chat = await start({ start: 'transient' }, 'auto')

  assert.equal(chat.started.ok, false)
  assert.match(chat.started.ok ? '' : chat.started.message, /timed out/)
  assert.deepEqual(chat.provider.starts, ['auto'])
  assert.deepEqual(notices(chat.events), [])
})

test('a session the provider says will not take its preset starts with no flag, whatever the words', async () => {
  const chat = await start({ start: 'marked' }, 'manual')

  assert.ok(chat.started.ok)
  assert.equal(chat.started.session.permissionPreset, 'none')
  assert.deepEqual(chat.provider.starts, ['manual', 'none'])
  assert.equal(notices(chat.events).length, 1)
})

test('a session whose provider marks its refusal of the preset final is never started again with no flag', async () => {
  const chat = await start({ start: 'final' }, 'manual')

  assert.equal(chat.started.ok, false)
  assert.equal(
    chat.started.ok ? '' : chat.started.message,
    'The permission mode Manual is not supported by Refusing CLI.',
  )
  assert.deepEqual(chat.provider.starts, ['manual'])
  assert.deepEqual(notices(chat.events), [])
})

// Through the real Antigravity provider: a chat asked for Manual or Auto, as a
// person whose default preset is Manual asks for every new chat, fails in
// plain words, and agy is never started under its own mode in its place.
test('an Antigravity chat asked for Manual or Auto fails and says what to choose, rather than running on Own settings', async () => {
  for (const permissionPreset of ['manual', 'auto'] as const) {
    const workspaceRoot = await mkdtemp(join(tmpdir(), 'builddog-permission-final-'))
    roots.add(workspaceRoot)
    const launches: string[][] = []
    const adapter = createAcpConversationProvider(
      ACP_PROFILES.find((profile) => profile.id === 'antigravity-agent')!,
      {
        detect: async () => process.execPath,
        buildEnv: async () => ({}),
        spawnChild: ((file: string, args: string[]) => {
          launches.push([file, ...args])
          throw new Error('agy must not be started')
        }) as never,
      },
    )
    const runtime = new ConversationRuntime({
      database: testChatDatabase(),
      adapters: [adapter],
      getProviderById: () => undefined,
      secretStore: { getStatus: async () => ({ ok: false, message: 'unused' }) },
    })
    runtimes.add(runtime)
    const events: ConversationEvent[] = []
    runtime.onEvent((next) => events.push(next))
    const started = await runtime.startSession({
      workspaceRoot,
      workspaceId: 'workspace',
      agentId: 'agent',
      providerId: 'antigravity-agent',
      modelId: 'default',
      permissionPreset,
    })

    assert.equal(started.ok, false)
    assert.equal(started.ok ? '' : started.message, copy.server.acpConversationProvider.antigravityPresetRefused)
    assert.deepEqual(launches, [], `${permissionPreset}: agy was not started`)
    assert.deepEqual(notices(events), [])
  }
})

test('a chat on no flag that fails is not sent again', async () => {
  const chat = await start({ turn: 'always' }, 'none')
  assert.ok(chat.started.ok)
  await chat.runtime.sendTurn({ sessionId: chat.started.session.sessionId, message: 'go' })

  assert.deepEqual(chat.provider.turns, ['none'])
  assert.deepEqual(chat.provider.presets, [])
})

test('a session that will not start under the mode starts with no flag, and the chat says so', async () => {
  const chat = await start({ start: 'flag' }, 'auto')

  assert.ok(chat.started.ok)
  assert.equal(chat.started.session.permissionPreset, 'none')
  assert.deepEqual(chat.provider.starts, ['auto', 'none'])
  const [notice] = notices(chat.events)
  assert.equal(notice?.payload?.permissionPreset, 'none')
  assert.match(String(notice?.payload?.notice), /^Refusing CLI wouldn’t start in Auto\./)
  assert.match(String(notice?.payload?.notice), /unknown option '--permission-mode'/)
})

test('a session that will not start with no flag either reports the first failure', async () => {
  const chat = await start({ start: 'always' }, 'bypass')

  assert.equal(chat.started.ok, false)
  assert.match(chat.started.ok ? '' : chat.started.message, /unknown option/)
  assert.deepEqual(chat.provider.starts, ['bypass', 'none'])
  assert.deepEqual(notices(chat.events), [])
})

test('a session that no flag gets past the refusal, and that fails for a reason of its own, reports that reason', async () => {
  const chat = await start({ start: 'flag-then-signed-out' }, 'auto')

  assert.deepEqual(chat.started, { ok: false, message: 'Not signed in.', failure: SIGNED_OUT })
  assert.deepEqual(chat.provider.starts, ['auto', 'none'])
  assert.deepEqual(notices(chat.events), [])
})

test("a turn held to a caller's limit below full access is not sent again with no flag", async () => {
  // `none` passes the CLI no setting, which may let it do everything: a send
  // held to a limit fails as it is rather than run that way.
  for (const limit of ['manual', 'auto'] as const) {
    const chat = await start({ turn: 'flag' }, limit)
    assert.ok(chat.started.ok)
    await chat.runtime.sendTurn({ sessionId: chat.started.session.sessionId, message: 'go', limit })

    assert.deepEqual(chat.provider.turns, [limit])
    assert.deepEqual(chat.provider.presets, [])
    assert.equal(chat.events.filter((next) => next.type === 'turn_failed').length, 1)
    assert.deepEqual(notices(chat.events), [])
  }
})

// The launch, the runtime and the Cursor and Kimi Code providers are the real
// ones: a CLI that was started here would have been started on its own settings.
test("a chat that is launched under a caller's limit never starts on its CLI's own settings", async () => {
  for (const [cli, reason] of [
    ['cursor', copy.shared.conversationHarness.cursorEditsFilesWithoutAsking],
    ['kimi-code', copy.shared.conversationHarness.kimiCodeEditsFilesIn],
  ] as const) {
    const workspaceRoot = await mkdtemp(join(tmpdir(), 'builddog-permission-limit-'))
    roots.add(workspaceRoot)
    const providerId = conversationProviderForCli(cli)!
    let spawned = 0
    const runtime = new ConversationRuntime({
      database: testChatDatabase(),
      adapters: [
        createAcpConversationProvider(
          ACP_PROFILES.find((profile) => profile.id === providerId)!,
          {
            detect: async () => process.execPath,
            buildEnv: async () => ({}),
            spawnChild: (() => {
              spawned += 1
              throw new Error('not in this test')
            }) as never,
          },
        ),
      ],
      getProviderById: () => undefined,
      secretStore: { getStatus: async () => ({ ok: false, message: 'unused' }) },
    })
    runtimes.add(runtime)
    const service = createConversationLaunchService({
      getWorkspace: () => ({ id: 'ws-1', folderPath: workspaceRoot, agents: {} }),
      getLaunchSettings: () => emptyAgentLaunchSettings(),
      writeAgent: () => ({ ok: true }),
      listWorkspaces: () => [],
      createWorkspace: () => ({ ok: false, message: 'not in this test' }),
      removeWorkspace: () => undefined,
      startSession: (input) => runtime.startSession(input),
      send: (input) => runtime.sendTurn(input),
      ensureSkillInstalled: async () => ({ ok: true, status: 'installed' }),
    })
    const launch = (limit?: 'auto') =>
      service.launch({
        workspaceId: 'ws-1',
        cli,
        prompt: 'Go.',
        permissionPreset: 'manual',
        ...(limit ? { limit } : {}),
      })

    const held = await launch('auto')
    assert.equal(held.ok, false)
    assert.ok(!held.ok && held.message.startsWith(reason), JSON.stringify(held))
    assert.equal(spawned, 0, `${cli} was not started`)
    // The person's own start is tried on the CLI's own settings, as before.
    await launch()
    assert.equal(spawned, 1)
  }
})

test("a stopped chat that a caller's message resumes under a limit never starts on its CLI's own settings", async () => {
  const refuses: Refuses = {}
  const chat = await start(refuses, 'auto')
  assert.ok(chat.started.ok)
  const { sessionId, workspaceId, agentId } = chat.started.session
  assert.ok((await chat.runtime.sendTurn({ sessionId, message: 'hello' })).ok)
  assert.ok((await chat.runtime.stopSession({ sessionId })).ok)
  const workspaceRoot = [...roots].at(-1)!
  const key = { workspaceRoot, workspaceId, agentId }
  const host = createConversationGatewayHost(
    chat.runtime,
    () => workspaceRoot,
    () => [{ workspaceRoot, workspaceId }],
    () => 'auto',
    () => null,
    async () => null,
  )
  refuses.start = 'marked'
  const sent = await host.command(key, 'agent', 'c1', { kind: 'send', message: 'go' }, undefined, { limit: 'auto' })
  assert.equal(sent.ok, false)
  assert.equal(sent.message, 'Cursor cannot be held to Manual.')
  assert.deepEqual(chat.provider.starts, ['auto', 'auto'])
  // The person's own message starts it as before.
  assert.ok((await host.command(key, 'phone', 'c2', { kind: 'send', message: 'go' })).ok)
  assert.equal(chat.provider.starts.at(-1), 'none')
  await host.dispose?.()
})
