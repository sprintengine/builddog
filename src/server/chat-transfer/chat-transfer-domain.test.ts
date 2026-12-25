import assert from 'node:assert/strict'
import { access, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, test } from 'vitest'

import type { StudioChatTransferPlace } from '../../../packages/studio-protocol/src/public'
import { ConversationAttachmentStore } from '../../main/conversation-attachment-store'
import { readChatPictures } from '../../main/chat-export/chat-export-source'
import { ConversationRuntime } from '../../main/conversation-runtime'
import { runGitCommand } from '../../main/git-run'
import type { ConversationProviderAdapter } from '../../main/providers/conversation-provider-adapter'
import { defaultAgent, type AgentState } from '../../shared/agent-state'
import type { ConversationEvent } from '../../shared/conversation-runtime'
import { openTestDatabase } from '../../../tests/studio-database'
import { setMachinePolicyForTests } from '../policy/machine-policy'
import { createChatTransferDomain, type ChatTransferChatRecord } from './chat-transfer-domain'

// Two machines, each a clone of one repository with a runtime, a database and
// chats of its own, and a client between them that only passes bytes on.

const PROVIDER = 'claude-agent'
const PICTURE = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=='

const runtimes: ConversationRuntime[] = []
afterEach(async () => {
  await Promise.all(runtimes.splice(0).map((runtime) => runtime.shutdown().catch(() => undefined)))
})

async function git(cwd: string, ...args: string[]): Promise<string> {
  const result = await runGitCommand(cwd, ['-c', 'user.name=Dev', '-c', 'user.email=dev@example.com', ...args])
  assert.ok(result.ok, `git ${args.join(' ')}: ${result.message ?? result.stderr}`)
  return result.stdout.trimEnd()
}
const there = (path: string) =>
  access(path).then(
    () => true,
    () => false,
  )

type Sent = { message: string; before?: string }

function agent(sent: Sent[], hold: { until?: Promise<void> }): ConversationProviderAdapter {
  const before = new Map<string, string | undefined>()
  const event = (input: object, type: ConversationEvent['type'], payload: object = {}) =>
    ({ ...input, id: '', type, createdAt: 0, payload }) as unknown as ConversationEvent
  const of = ({ sessionId, workspaceId, agentId, providerId, modelId }: Record<string, unknown>) => ({
    sessionId,
    workspaceId,
    agentId,
    providerId,
    modelId,
  })
  return {
    id: PROVIDER,
    displayName: 'Claude Code',
    sessions: 'stateful',
    capabilities: { images: true, handoff: true, skills: 'native' } as ConversationProviderAdapter['capabilities'],
    listModels: () => ['model'],
    startSession: (input) => {
      before.set(input.sessionId, input.handoffSeed)
      return [event(of(input), 'session_started', { providerSessionId: input.resumeSessionId ?? 'session' })]
    },
    async *sendTurn(input) {
      const told = before.get(input.sessionId)
      sent.push({ message: input.message, ...(told ? { before: told } : {}) })
      before.delete(input.sessionId)
      yield event(of(input), 'turn_started', { turnId: input.turnId })
      if (told) yield event(of(input), 'session_updated', { historySeeded: true })
      await hold.until
      yield event(of(input), 'content_delta', { turnId: input.turnId, text: `Did: ${input.message}` })
      yield event(of(input), 'turn_completed', { turnId: input.turnId })
    },
    resolveApproval: () => [],
    interrupt: () => [],
    stopSession: (input) => [event(of(input), 'session_closed')],
    handoff: async () => ({ ok: true as const }),
  }
}

async function machine(dir: string, name: string, origin: string) {
  const root = join(dir, name)
  await git(dir, 'clone', '--quiet', origin, root)
  const records = new Map<string, ChatTransferChatRecord & { settled?: boolean }>()
  records.set('project', { id: 'project', name: 'Project', folderPath: root, agents: {} })
  const sent: Sent[] = []
  const hold: { until?: Promise<void> } = {}
  const told: string[] = []
  const flags = { installed: true, failCreate: false, scheduled: false }
  const dataDir = join(dir, `${name}-data`)
  const database = openTestDatabase(await mkdtemp(join(dir, `${name}-db-`)))
  const runtime: ConversationRuntime = new ConversationRuntime({
    database,
    adapters: [agent(sent, hold)],
    getProviderById: () => undefined,
    attachmentStore: new ConversationAttachmentStore(dataDir),
    chatAway: (chat) => transfers.away(chat),
    secretStore: { getStatus: async () => ({ ok: false, message: 'unused' }) },
  })
  runtimes.push(runtime)
  let made = 0
  const transfers = createChatTransferDomain({
    database,
    dataDir: () => dataDir,
    record: (id) => records.get(id) ?? null,
    runtime,
    readPictures: (events) => readChatPictures(runtime, events),
    messageWaiting: () => false,
    messageScheduled: () => flags.scheduled,
    createWorkspace: (request) => {
      if (flags.failCreate) return { ok: false, message: 'The disk is full.' }
      const id = `${name}-${++made}`
      records.set(id, {
        id,
        name: request.name ?? '',
        folderPath: request.folderPath ?? null,
        worktree: request.worktree ?? null,
        agents: request.agents ?? {},
      })
      return { ok: true, workspaceId: id }
    },
    setChoices: (id, { highlight, ...choices }) =>
      void Object.assign(records.get(id)!, choices, highlight ? { highlight } : {}),
    removeWorkspace: (id) => void records.delete(id),
    settle: (id, settled) => {
      records.get(id)!.settled = settled
    },
    send: async (chat, message) => {
      told.push(message)
      await say(chat, message)
    },
    name: () => name,
    installed: () => flags.installed,
    log: () => undefined,
  })
  const keyOf = (chat: { workspaceId: string; agentId: string }) => ({
    ...chat,
    workspaceRoot: records.get(chat.workspaceId)!.folderPath!,
  })
  async function say(chat: { workspaceId: string; agentId: string }, message: string, picture = false) {
    const started = await runtime.startSession({ ...keyOf(chat), providerId: PROVIDER, modelId: 'model' })
    if (!started.ok) return started
    return runtime.sendTurn({
      sessionId: started.session.sessionId,
      message,
      ...(picture
        ? {
            attachments: [
              {
                id: 'p',
                mediaType: 'image/png',
                dataBase64: PICTURE,
                byteLength: Buffer.from(PICTURE, 'base64').length,
              },
            ],
          }
        : {}),
    })
  }
  return {
    root,
    records,
    sent,
    hold,
    told,
    flags,
    runtime,
    transfers,
    say,
    place: { environmentId: `env-${name}`, name } as StudioChatTransferPlace,
    newChat: (folderPath = root) => {
      const chat = { workspaceId: 'chat', agentId: 'agent' }
      const record: AgentState = {
        ...defaultAgent('agent', 'Fix it'),
        runtimeKind: 'conversation',
        conversation: { providerId: PROVIDER, modelId: 'model' },
        cliPermissionPreset: 'bypass',
      }
      records.set('chat', { id: 'chat', name: 'Fix it', folderPath, agents: { agent: record } })
      return chat
    },
    read: async (chat: { workspaceId: string; agentId: string }) => {
      const read = await runtime.readTranscript(keyOf(chat), { all: true })
      assert.ok(read.ok)
      return read.events
    },
  }
}
type Machine = Awaited<ReturnType<typeof machine>>

async function setup() {
  const dir = await mkdtemp(join(tmpdir(), 'chat-transfer-'))
  const origin = join(dir, 'origin.git')
  await git(dir, 'init', '--quiet', '--bare', '-b', 'main', origin)
  const seed = join(dir, 'seed')
  await git(dir, 'clone', '--quiet', origin, seed)
  await writeFile(join(seed, 'a.txt'), 'one\n')
  await git(seed, 'add', '-A')
  await git(seed, 'commit', '--quiet', '-m', 'first')
  await git(seed, 'push', '--quiet', 'origin', 'HEAD:main')
  const laptop = await machine(dir, 'laptop', origin)
  const desk = await machine(dir, 'desk', origin)
  await git(laptop.root, 'switch', '--quiet', '-c', 'feat/x')
  return { laptop, desk }
}

async function carry(from: Machine, to: Machine, transferId: string, bytes: number): Promise<void> {
  for (let offset = 0; offset < bytes;) {
    const part = await from.transfers.read(transferId, offset)
    assert.ok(part.ok)
    const taken = await to.transfers.receive(transferId, offset, Buffer.from(part.value.dataBase64, 'base64'))
    assert.ok(taken.ok)
    offset = taken.value.received
  }
}

async function move(from: Machine, to: Machine, chat: { workspaceId: string; agentId: string }) {
  const begun = await from.transfers.begin(chat, to.place)
  assert.ok(begun.ok, JSON.stringify(begun))
  const { transferId, bytes } = begun.value
  await carry(from, to, transferId, bytes)
  const arrived = await to.transfers.arrive({ transferId, bytes, workspaceId: 'project', from: from.place })
  assert.ok(arrived.ok, JSON.stringify(arrived))
  const there = { workspaceId: arrived.value.workspaceId, agentId: arrived.value.agentId }
  assert.ok((await from.transfers.finish(transferId, { ...to.place, ...there })).ok)
  return { transferId, bytes, chat: there }
}
const settledTurns = (on: Machine, count: number) =>
  assert.doesNotReject(async () => {
    for (let tries = 0; on.sent.length < count || tries < 5; tries++) {
      if (tries > 400) throw new Error('the agent was never told')
      await new Promise((done) => setTimeout(done, 10))
    }
  })

test('a chat goes on on the other machine with its messages, picture and work, and comes back to where it was', async () => {
  const { laptop, desk } = await setup()
  const chat = laptop.newChat()
  assert.ok((await laptop.say(chat, 'Look at this', true))?.ok)
  await writeFile(join(laptop.root, 'a.txt'), 'changed\n')
  await writeFile(join(laptop.root, 'new.txt'), 'new\n')

  const out = await move(laptop, desk, chat)
  await settledTurns(desk, 1)

  const record = desk.records.get(out.chat.workspaceId)!
  assert.equal(record.name, 'Fix it')
  assert.equal(record.worktree?.branch, 'feat/x')
  assert.equal(record.agents[out.chat.agentId]?.cliPermissionPreset, 'bypass')
  assert.equal(await readFile(join(record.folderPath!, 'a.txt'), 'utf8'), 'changed\n')
  assert.equal(await readFile(join(record.folderPath!, 'new.txt'), 'utf8'), 'new\n')

  // The agent there is told what was said, and the chat shows it.
  assert.match(desk.sent[0]!.message, /moved here from another machine \(laptop\)/u)
  assert.match(desk.sent[0]!.before ?? '', /Look at this/u)
  const events = await desk.read(out.chat)
  const first = events.find((event) => event.type === 'user_message')!
  const [picture] = first.payload!.attachments as Array<{ ref: string }>
  const shown = await desk.runtime.readAttachment(picture!.ref)
  assert.ok(shown.ok && shown.dataBase64 === PICTURE)
  assert.equal(events.find((event) => event.type === 'context_handed_off')?.payload?.fromMachine, 'laptop')

  // The chat that left takes no more messages, and says where it went.
  assert.equal(laptop.records.get('chat')!.settled, true)
  const refused = await laptop.say(chat, 'Still there?')
  assert.ok(refused && !refused.ok && /went to desk/u.test(refused.message ?? ''))
  const last = (await laptop.read(chat)).at(-1)!
  assert.equal(last.type, 'chat_transferred')
  assert.deepEqual(last.payload?.to, { ...desk.place, ...out.chat })

  // Back again: the laptop's own checkout is as the chat left it, so it is used.
  await writeFile(join(record.folderPath!, 'more.txt'), 'more\n')
  const back = await move(desk, laptop, out.chat)
  await settledTurns(laptop, 2)
  assert.equal(laptop.records.get(back.chat.workspaceId)!.folderPath, laptop.root)
  assert.equal(laptop.records.get(back.chat.workspaceId)!.worktree, null)
  assert.equal(await readFile(join(laptop.root, 'more.txt'), 'utf8'), 'more\n')
  assert.match(laptop.sent[1]!.before ?? '', /Look at this/u)
})

test('a chat keeps the choices that were made for it, and the skills that the other machine has too', async () => {
  const { laptop, desk } = await setup()
  const chat = laptop.newChat()
  const skill = join(laptop.root, '.claude', 'skills', 'house-style')
  await mkdir(skill, { recursive: true })
  await writeFile(join(skill, 'SKILL.md'), '---\nname: house-style\ndescription: How we write.\n---\nWrite plainly.\n')
  const record = laptop.records.get('chat')!
  Object.assign(record, {
    autoCompactEnabled: false,
    autoSettleEnabled: true,
    highlight: { starred: true, color: 'green' },
  })
  record.agents.agent!.conversationSkills = ['house-style', 'only-on-the-laptop']
  assert.ok((await laptop.say(chat, 'Hello'))?.ok)

  const out = await move(laptop, desk, chat)
  await settledTurns(desk, 1)
  const there = desk.records.get(out.chat.workspaceId)!
  assert.equal(there.autoCompactEnabled, false)
  assert.equal(there.autoSettleEnabled, true)
  assert.deepEqual(there.highlight, { starred: true, color: 'green' })
  assert.deepEqual(there.agents[out.chat.agentId]!.conversationSkills, ['house-style'])

  // A chat that follows the defaults goes on following them, those of the machine that it is on.
  const plain = await setup()
  const other = plain.laptop.newChat()
  assert.ok((await plain.laptop.say(other, 'Hello'))?.ok)
  const moved = await move(plain.laptop, plain.desk, other)
  const follows = plain.desk.records.get(moved.chat.workspaceId)!
  assert.ok(!('autoCompactEnabled' in follows) && !('autoSettleEnabled' in follows) && !('highlight' in follows))
  assert.equal(follows.agents[moved.chat.agentId]!.conversationSkills, undefined)
})

test('arriving twice makes one chat, and a move that was cut short goes on under the same id', async () => {
  const { laptop, desk } = await setup()
  const chat = laptop.newChat()
  await laptop.say(chat, 'Hello')
  const begun = await laptop.transfers.begin(chat, desk.place)
  assert.ok(begun.ok)
  const again = await laptop.transfers.begin(chat, desk.place)
  assert.ok(again.ok)
  assert.equal(again.value.transferId, begun.value.transferId)
  assert.deepEqual([begun.value.again, again.value.again], [false, true])
  const elsewhere = await laptop.transfers.begin(chat, { environmentId: 'env-other', name: 'other' })
  assert.ok(!elsewhere.ok && elsewhere.code === 'conflict')

  const { transferId, bytes } = again.value
  await carry(laptop, desk, transferId, bytes)
  const input = { transferId, bytes, workspaceId: 'project', from: laptop.place }
  const [one, two] = await Promise.all([desk.transfers.arrive(input), desk.transfers.arrive(input)])
  assert.deepEqual(one, two)
  assert.deepEqual(await desk.transfers.arrive(input), one)
  assert.equal(desk.records.size, 2)
  assert.ok(one.ok)
  assert.deepEqual((await desk.transfers.check(transferId)).arrived, one.value)
  await settledTurns(desk, 1)
  assert.equal(desk.told.length, 1)
})

test('a chat whose move fails there leaves nothing behind, and goes on here', async () => {
  const { laptop, desk } = await setup()
  const chat = laptop.newChat()
  await laptop.say(chat, 'Hello')
  const begun = await laptop.transfers.begin(chat, desk.place)
  assert.ok(begun.ok)
  const during = await laptop.say(chat, 'Wait')
  assert.ok(during && !during.ok && /on its way to desk/u.test(during.message ?? ''))
  const { transferId, bytes } = begun.value
  await carry(laptop, desk, transferId, bytes)
  desk.flags.failCreate = true
  const failed = await desk.transfers.arrive({ transferId, bytes, workspaceId: 'project', from: laptop.place })
  assert.ok(!failed.ok && /disk is full/u.test(failed.message))
  assert.equal((await git(desk.root, 'worktree', 'list')).split('\n').length, 1)
  assert.equal(await git(desk.root, 'branch', '--list', 'feat/x'), '')

  assert.ok((await laptop.transfers.cancel(chat)).ok)
  assert.ok((await laptop.say(chat, 'Go on'))?.ok)
  assert.equal(laptop.sent.at(-1)!.message, 'Go on')
})

test('a move that was begun before stays locked when it cannot be packed again', async () => {
  const { laptop, desk } = await setup()
  const chat = laptop.newChat()
  await laptop.say(chat, 'Hello')
  assert.ok((await laptop.transfers.begin(chat, desk.place)).ok)
  await writeFile(join(laptop.root, '.git', 'MERGE_HEAD'), `${await git(laptop.root, 'rev-parse', 'HEAD')}\n`)
  assert.ok(!(await laptop.transfers.begin(chat, desk.place)).ok)
  assert.match((await laptop.transfers.away(chat)) ?? '', /on its way to desk/u)
})

test('a chat that shares its workspace with another agent stays', async () => {
  const { laptop, desk } = await setup()
  const chat = laptop.newChat()
  await laptop.say(chat, 'Hello')
  const { agents } = laptop.records.get('chat')!
  agents.other = { ...agents.agent!, id: 'other' }
  const refused = await laptop.transfers.begin(chat, desk.place)
  assert.ok(!refused.ok && /one agent/u.test(refused.message))
  assert.equal(await laptop.transfers.away(chat), null)
})

test('a chat waits for its agent, and one outside git or without the CLI there is refused', async () => {
  const { laptop, desk } = await setup()
  const chat = laptop.newChat()
  let done = () => {}
  laptop.hold.until = new Promise((resolve) => (done = resolve))
  const turn = laptop.say(chat, 'Work')
  await settledTurns(laptop, 1)
  const busy = await laptop.transfers.begin(chat, desk.place)
  assert.ok(!busy.ok && busy.code === 'busy')
  done()
  await turn
  assert.ok((await laptop.transfers.begin(chat, desk.place)).ok)
  await laptop.transfers.cancel(chat)

  desk.flags.installed = false
  assert.match((await desk.transfers.check('x', 'claude-code')).refused ?? '', /not installed/u)

  const bare = await mkdtemp(join(tmpdir(), 'chat-transfer-bare-'))
  const outside = await laptop.transfers.begin(laptop.newChat(bare), desk.place)
  assert.ok(!outside.ok && /git repository/u.test(outside.message))
  await rm(bare, { recursive: true, force: true })
  assert.equal(await there(bare), false)
})

test('a machine whose managed policy refuses the chat’s agent turns the chat away, and it stays where it was', async () => {
  const { laptop, desk } = await setup()
  const chat = laptop.newChat()
  await laptop.say(chat, 'Hello')
  setMachinePolicyForTests({
    state: 'managed',
    policy: { version: 1, organization: 'Acme', limits: { agents: { allow: ['codex'] } } },
    source: { kind: 'linux-file', location: '/etc/builddog/policy.json' },
    fingerprint: '0123456789abcdef',
  })
  try {
    const said = /Acme manages BuildDog on that machine and doesn’t allow claude-code there/u
    assert.match((await desk.transfers.check('x', 'claude-code')).refused ?? '', said)
    assert.equal((await desk.transfers.check('x', 'codex')).refused, undefined)

    // The same answer to a client that did not ask first.
    const begun = await laptop.transfers.begin(chat, desk.place)
    assert.ok(begun.ok)
    const { transferId, bytes } = begun.value
    const chunk = await laptop.transfers.read(transferId, 0)
    assert.ok(chunk.ok)
    await desk.transfers.receive(transferId, 0, Buffer.from(chunk.value.dataBase64, 'base64'))
    const arrived = await desk.transfers.arrive({ transferId, bytes, workspaceId: 'project', from: laptop.place })
    assert.ok(!arrived.ok && said.test(arrived.message))
    assert.deepEqual(desk.told, [])
    assert.ok((await laptop.transfers.cancel(chat)).ok)
    assert.equal(await laptop.transfers.away(chat), null)
  } finally {
    setMachinePolicyForTests({ state: 'unmanaged' })
  }
})

test('a chat with a message scheduled for later does not move, says why at once, and still takes messages', async () => {
  const { laptop, desk } = await setup()
  const chat = laptop.newChat()
  await laptop.say(chat, 'Hello')
  laptop.flags.scheduled = true
  const refused = await laptop.transfers.begin(chat, desk.place)
  // A client waits and asks again for as long as the answer is `busy`.
  assert.ok(!refused.ok && refused.code === 'conflict')
  assert.match(refused.message, /has a scheduled message\. Send it now or delete it/u)
  assert.equal(await laptop.transfers.away(chat), null)
  assert.ok((await laptop.say(chat, 'Go on'))?.ok)

  laptop.flags.scheduled = false
  assert.ok((await laptop.transfers.begin(chat, desk.place)).ok)
})
