import assert from 'node:assert/strict'
import { access, mkdir, mkdtemp, readdir, readFile, realpath, rm, symlink, truncate, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import { afterEach, test } from 'vitest'

import type { StudioAgentSurfacePush, StudioChatTransferPlace } from '../../../packages/studio-protocol/src/public'
import {
  createTailnetFileUploads,
  MOVED_FILES_OWNER,
  TAILNET_UPLOADS_DIRNAME,
} from '../../main/automation/tailnet/tailnet-file-uploads'
import { ConversationAttachmentStore } from '../../main/conversation-attachment-store'
import { readChatPictures } from '../../main/chat-export/chat-export-source'
import { ConversationRuntime } from '../../main/conversation-runtime'
import { runGitCommand } from '../../main/git-run'
import { uploadStillSent } from '../../main/upload-references'
import type { ConversationProviderAdapter } from '../../main/providers/conversation-provider-adapter'
import { defaultAgent, type AgentState } from '../../shared/agent-state'
import type { ConversationEvent } from '../../shared/conversation-runtime'
import { openTestDatabase } from '../../../tests/studio-database'
import { createAgentSurfaces } from '../agent-surfaces/agent-surfaces'
import { createArtifacts } from '../artifacts/artifacts'
import { createPullRequestRecord } from '../pull-requests/pull-request-record'
import { setMachinePolicyForTests } from '../policy/machine-policy'
import { uploadOwnerDir } from '../web/web-uploads'
import { createChatTransferDomain, type ChatTransferChatRecord } from './chat-transfer-domain'
import { readTransferPackage, writeTransferPackage, type TransferManifest } from './transfer-package'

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

/** What an arrival had made last when the server stopped. */
type Step = 'worktree' | 'workspace' | 'transcript'
/** The mark that the first machine had just written into the chat when its server stopped. */
type MarkStep = 'stayed' | 'moved'

async function machine(dir: string, name: string, origin: string) {
  const root = join(dir, name)
  await git(dir, 'clone', '--quiet', origin, root)
  const records = new Map<string, ChatTransferChatRecord & { settled?: boolean }>()
  records.set('project', { id: 'project', name: 'Project', folderPath: root, agents: {} })
  const sent: Sent[] = []
  const hold: { until?: Promise<void> } = {}
  const told: string[] = []
  const flags = {
    installed: true,
    failCreate: false,
    scheduled: false,
    project: false,
    secretAsked: false,
    /** This machine runs a build that lets a chat take messages while it arrives. */
    olderBuild: false,
    unreadable: false,
    failMark: false,
    artifactBytes: 1024 * 1024,
    surfaceBytes: 1024 * 1024,
  }
  const dataDir = join(dir, `${name}-data`)
  await mkdir(dataDir)
  const database = openTestDatabase(await mkdtemp(join(dir, `${name}-db-`)))
  const runtime: ConversationRuntime = new ConversationRuntime({
    database,
    adapters: [agent(sent, hold)],
    getProviderById: () => undefined,
    attachmentStore: new ConversationAttachmentStore(dataDir),
    uploadRoots: [join(dataDir, TAILNET_UPLOADS_DIRNAME)],
    chatAway: async (chat) => (flags.olderBuild ? null : transfers.away(chat)),
    personAwaitedSince: () => (flags.secretAsked ? 1 : undefined),
    secretStore: { getStatus: async () => ({ ok: false, message: 'unused' }) },
  })
  runtimes.push(runtime)
  let made = 0
  const artifacts = createArtifacts({ database })
  const surfaces = createAgentSurfaces({ database, deliver: () => ({ ok: true }) })
  const pullRequests = createPullRequestRecord({
    database,
    reads: {
      readPullRequestState: async () => ({ settled: false, reason: 'gh-missing' }),
      readPullRequestWatch: async () => ({ settled: false, reason: 'gh-missing' }),
      readRateLimitReset: async () => null,
    },
    logWarning: () => undefined,
  })
  /** While set, the server stops at this step of an arrival, as if it was killed there. */
  const stop: { at?: Step | MarkStep; reached: boolean } = { reached: false }
  const stopped = () => {
    stop.reached = true
    return new Promise<never>(() => undefined)
  }
  /** The domain as the server makes it when it starts. */
  const start = () =>
    createChatTransferDomain({
      database,
      dataDir: () => dataDir,
      record: (id) => records.get(id) ?? null,
      records: () => [...records.values()],
      runtime: {
        departChat: (...args) => runtime.departChat(...args),
        markTransfer: async (...args) => {
          if (flags.failMark) throw new Error('The disk is full.')
          await runtime.markTransfer(...args)
          if (stop.at === args[1].state) await stopped()
        },
        receiveTranscript: (input) => runtime.receiveTranscript(input),
        readTranscript: async (...args) =>
          flags.unreadable ? { ok: false, message: 'No.' } : runtime.readTranscript(...args),
        usableSkills: (input) => (stop.at === 'worktree' ? stopped() : runtime.usableSkills(input)),
      },
      readPictures: (events) => readChatPictures(runtime, events),
      environmentId: () => `env-${name}`,
      packArtifacts: (chat) => artifacts.pack(chat, flags.artifactBytes),
      keepArtifacts: (chat, moved) => (stop.at === 'workspace' ? stopped() : artifacts.unpack(chat, moved)),
      packSurfaces: (chat) => surfaces.pack(chat, flags.surfaceBytes),
      keepSurfaces: (chat, moved) => surfaces.unpack(chat, moved),
      packPullRequests: (chat) => pullRequests.pack(chat),
      keepPullRequests: (chat, moved, left) =>
        stop.at === 'transcript' ? stopped() : pullRequests.receive(chat, moved, left),
      messageWaiting: () => false,
      messageScheduled: () => flags.scheduled,
      ofProject: () => flags.project,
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
      holdFolder: async (path) =>
        [...records.values()].some((record) => record.folderPath?.startsWith(path))
          ? null
          : { release: () => undefined },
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
  let transfers = start()
  const keyOf = (chat: { workspaceId: string; agentId: string }) => ({
    ...chat,
    workspaceRoot: records.get(chat.workspaceId)!.folderPath!,
  })
  async function say(
    chat: { workspaceId: string; agentId: string },
    message: string,
    picture = false,
    files: string[] = [],
  ) {
    const started = await runtime.startSession({ ...keyOf(chat), providerId: PROVIDER, modelId: 'model' })
    if (!started.ok) return started
    return runtime.sendTurn({
      sessionId: started.session.sessionId,
      message,
      ...(files.length ? { files: files.map((path) => ({ path })) } : {}),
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
  const movedFiles = join(dataDir, TAILNET_UPLOADS_DIRNAME, uploadOwnerDir(MOVED_FILES_OWNER))
  return {
    root,
    dataDir,
    /** The folders of the files that came here with a chat. */
    kept: async () => (await readdir(movedFiles).catch(() => [])).map((name) => join(movedFiles, name)),
    records,
    sent,
    hold,
    told,
    flags,
    runtime,
    get transfers() {
      return transfers
    },
    database,
    stop,
    restart: () => {
      Object.assign(stop, { at: undefined, reached: false })
      transfers = start()
    },
    artifacts,
    surfaces,
    pullRequests,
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
  return { transferId, bytes, chat: there, missing: arrived.value.missingFiles, arrived: arrived.value }
}

/** A move whose arrival a stop of the other machine's server cut short, before that server starts again. */
async function cutShort(step: Step) {
  const { laptop, desk } = await setup()
  const chat = laptop.newChat()
  // Its skills are looked up between its worktree and its workspace.
  laptop.records.get('chat')!.agents.agent!.conversationSkills = ['none']
  await laptop.say(chat, 'Hello')
  await writeFile(join(laptop.root, 'wip.txt'), 'unsaved')
  const begun = await laptop.transfers.begin(chat, desk.place)
  assert.ok(begun.ok)
  const { transferId, bytes } = begun.value
  const input = { transferId, workspaceId: 'project', from: laptop.place }
  await carry(laptop, desk, transferId, bytes)
  desk.stop.at = step
  void desk.transfers.arrive({ ...input, bytes })
  await until(() => desk.stop.reached)
  return {
    laptop,
    desk,
    chat,
    transferId,
    half: () => [...desk.records.values()].at(-1)!,
    tryAgain: async () => {
      const again = await laptop.transfers.begin(chat, desk.place)
      assert.ok(again.ok)
      assert.equal(again.value.transferId, transferId)
      await carry(laptop, desk, transferId, again.value.bytes)
      const arrived = await desk.transfers.arrive({ ...input, bytes: again.value.bytes })
      assert.ok(arrived.ok, JSON.stringify(arrived))
      return arrived.value
    },
  }
}

async function until(done: () => boolean): Promise<void> {
  for (let tries = 0; !done(); tries++) {
    if (tries > 400) throw new Error('it never happened')
    await new Promise((resolve) => setTimeout(resolve, 10))
  }
}
const settledTurns = (on: Machine, count: number) =>
  assert.doesNotReject(async () => {
    for (let tries = 0; on.sent.length < count || tries < 5; tries++) {
      if (tries > 400) throw new Error('the agent was never told')
      await new Promise((done) => setTimeout(done, 10))
    }
  })

test('a chat’s artifacts go with it, and the links to them name the chat that has them now', async () => {
  const { laptop, desk } = await setup()
  const chat = laptop.newChat()
  await laptop.artifacts.save(chat, { id: 'plan', title: 'Plan', format: 'document', content: '# One' })
  await laptop.artifacts.save(chat, { id: 'plan', content: '# Two' })
  assert.ok((await laptop.say(chat, '[Plan](builddog://artifact/env-laptop/chat/agent/plan)'))?.ok)

  const out = await move(laptop, desk, chat)
  assert.deepEqual(await desk.artifacts.list(out.chat), await laptop.artifacts.list(chat))
  const { workspaceId, agentId } = out.chat
  const said = JSON.stringify(await desk.read(out.chat))
  assert.ok(said.includes(`builddog://artifact/env-desk/${workspaceId}/${agentId}/plan`))
  assert.ok(!said.includes('builddog://artifact/env-laptop'))
})

test('artifacts that are too large to go with a chat are named to the person and the agent', async () => {
  const { laptop, desk } = await setup()
  const chat = laptop.newChat()
  await laptop.artifacts.save(chat, { id: 'big', title: 'Big "plan"', format: 'document', content: 'x'.repeat(50) })
  await laptop.artifacts.save(chat, { id: 'small', title: 'Small', format: 'document', content: 'small' })
  laptop.flags.artifactBytes = 20
  const linkTo = (id: string) => `builddog://artifact/env-laptop/chat/agent/${id}`
  assert.ok((await laptop.say(chat, `Look at [one](${linkTo('big')}) and [two](${linkTo('small')})`))?.ok)

  const out = await move(laptop, desk, chat)
  await settledTurns(desk, 1)
  assert.deepEqual(out.arrived.missingArtifacts, ['Big "plan"'])
  assert.deepEqual((await desk.transfers.check(out.transferId)).arrived, out.arrived)
  assert.deepEqual(
    (await desk.artifacts.list(out.chat)).map(({ id }) => id),
    ['small'],
  )
  assert.match(desk.told[0]!, /artifacts were too large to come along.*: "Big \\"plan\\""\. /u)

  // The one that stayed behind still opens where it is.
  const said = JSON.stringify(await desk.read(out.chat))
  assert.ok(said.includes(linkTo('big')))
  assert.ok(!said.includes(linkTo('small')))
  assert.ok(said.includes(`builddog://artifact/env-desk/${out.chat.workspaceId}/${out.chat.agentId}/small`))

  // On its way back all of them fit, so nothing is said.
  const back = await move(desk, laptop, out.chat)
  await settledTurns(laptop, 2)
  assert.ok(!('missingArtifacts' in back.arrived))
  assert.doesNotMatch(laptop.told[0]!, /too large/u)
})

test('what the agent drew in a chat goes with it, and what is too large is named', async () => {
  const { laptop, desk } = await setup()
  const chat = laptop.newChat()
  assert.ok((await laptop.say(chat, 'Ask me'))?.ok)
  const draw = async (surfaceId: string, text: string) =>
    assert.ok(
      (
        await laptop.surfaces.show(chat, {
          surfaceId,
          components: [{ id: 'root', component: 'Text', text }],
          data: { env: 'staging' },
          mode: 'ask',
        })
      ).ok,
    )
  await draw('big', 'x'.repeat(2_000))
  await draw('small', 'Deploy?')
  laptop.flags.surfaceBytes = 1_500

  const out = await move(laptop, desk, chat)
  await settledTurns(desk, 1)
  assert.deepEqual(out.arrived.missingSurfaces, ['big'])
  assert.match(desk.told[0]!, /surfaces that you drew were too large to come along.*: "big"\. /u)
  const pushed: StudioAgentSurfacePush[] = []
  const followed = desk.surfaces.open({
    connectionId: 'c1',
    chat: out.chat,
    surfaceId: 'small',
    invoker: () => ({ name: null, mayAnswer: true }),
    push: (payload) => pushed.push(payload),
  })
  assert.ok(followed.ok)
  await until(() => pushed.length >= 3)
  assert.match(JSON.stringify(pushed), /Deploy\?/u)
  // It still waits for the person's answer.
  assert.deepEqual(pushed.at(-1), { type: 'state', state: 'open', mode: 'ask' })
})

test('a chat’s pull requests and the watches on them go with it, and come back with it', async () => {
  const { laptop, desk } = await setup()
  const chat = laptop.newChat()
  const url = (number: number) => `https://github.com/acme/app/pull/${number}`
  assert.ok((await laptop.say(chat, 'Look after these'))?.ok)
  await laptop.pullRequests.noteOpened(chat, { url: url(1), title: 'First' })
  assert.ok((await laptop.pullRequests.watch(chat, { url: url(2) })).ok)

  const out = await move(laptop, desk, chat)
  await settledTurns(desk, 1)
  const here = (on: Machine, of: typeof chat) =>
    on.pullRequests
      .forConversation(of)
      .map((entry) => [entry.number, entry.title, Boolean(entry.watch)])
      .sort()
  assert.deepEqual(here(desk, out.chat), [
    [1, 'First', false],
    [2, '', true],
  ])
  assert.ok(!('missingPullRequests' in out.arrived))

  // The chat that it left still has them, and the one that comes back is another: it gets them.
  const back = await move(desk, laptop, out.chat)
  await settledTurns(laptop, 2)
  assert.equal(here(laptop, back.chat).length, 2)
  assert.deepEqual(laptop.pullRequests.watches(), [{ conversation: back.chat, url: url(2) }])
  assert.ok(!('missingPullRequests' in back.arrived))
})

test('a pull request that another chat there has does not stop a move, and is named', async () => {
  const { laptop, desk } = await setup()
  const chat = laptop.newChat()
  const url = 'https://github.com/acme/app/pull/1'
  assert.ok((await laptop.say(chat, 'Look after this'))?.ok)
  assert.ok((await laptop.pullRequests.watch(chat, { url })).ok)
  const other = desk.newChat()
  assert.ok((await desk.pullRequests.noteOpened(other, { url })).ok)

  const out = await move(laptop, desk, chat)
  await settledTurns(desk, 1)
  assert.deepEqual(out.arrived.missingPullRequests, ['acme/app#1'])
  assert.match(desk.told[0]!, /pull requests are not linked to this chat here.*"acme\/app#1"/u)
  assert.equal(desk.pullRequests.forConversation(other).length, 1)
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

test('work that was done in a chat whose move was cut short is there after the move is tried again', async () => {
  const { desk, half, tryAgain } = await cutShort('workspace')
  desk.restart()
  const work = join(half().folderPath!, 'work.txt')
  await writeFile(work, 'an hour of work')

  const arrived = await tryAgain()
  assert.equal(await readFile(work, 'utf8'), 'an hour of work')
  assert.notEqual(desk.records.get(arrived.workspaceId)!.folderPath, dirname(work))
})

test.each<Step>(['worktree', 'workspace', 'transcript'])(
  'a server that stops after the %s of an arriving chat was made takes the half-made chat away, and the next try makes one chat',
  async (step) => {
    const { laptop, desk, chat, transferId, tryAgain } = await cutShort(step)
    const before = await laptop.read(chat)
    const branch = await git(desk.root, 'rev-parse', 'feat/x')
    desk.restart()

    assert.equal((await desk.transfers.check(transferId)).arrived, null)
    await desk.transfers.away(chat)
    assert.deepEqual([...desk.records.keys()], ['project'])
    // The branch stays where the arrival put it, and the first machine keeps all of the chat, locked.
    assert.equal(await git(desk.root, 'rev-parse', 'feat/x'), branch)
    assert.deepEqual(await laptop.read(chat), before)
    assert.equal(await readFile(join(laptop.root, 'wip.txt'), 'utf8'), 'unsaved')
    assert.match((await laptop.transfers.away(chat)) ?? '', /on its way to desk/u)

    const arrived = await tryAgain()
    assert.equal(desk.records.size, 2)
    assert.equal(arrived.branch, 'feat/x')
    assert.equal((await git(desk.root, 'worktree', 'list')).split('\n').length, 2)
    const folder = desk.records.get(arrived.workspaceId)!.folderPath!
    assert.equal(await readFile(join(folder, 'wip.txt'), 'utf8'), 'unsaved')
    // It has arrived, so another start leaves it alone.
    desk.restart()
    assert.equal(await desk.transfers.away(arrived), null)
    assert.equal(desk.records.size, 2)
  },
)

test('a chat takes no messages and does not move on while it is still arriving', async () => {
  const { laptop, desk, half } = await cutShort('transcript')
  const chat = { workspaceId: half().id, agentId: Object.keys(half().agents)[0]! }
  const said = await desk.say(chat, 'Too early')
  assert.ok(said && !said.ok && /still arriving/u.test(said.message ?? ''))
  const begun = await desk.transfers.begin(chat, laptop.place)
  assert.ok(!begun.ok && begun.code === 'busy')
})

test('a half-made chat that somebody has written in stays, and keeps its folder when the move is tried again', async () => {
  const { desk, half, tryAgain } = await cutShort('transcript')
  const kept = half()
  desk.flags.olderBuild = true
  const chat = { workspaceId: kept.id, agentId: Object.keys(kept.agents)[0]! }
  assert.ok((await desk.say(chat, 'Carry on'))?.ok)
  await settledTurns(desk, 1)
  desk.flags.olderBuild = false
  desk.restart()

  assert.equal(await desk.transfers.away(chat), null)
  assert.equal(desk.records.get(kept.id), kept)
  const arrived = await tryAgain()
  assert.equal(desk.records.get(kept.id), kept)
  assert.notEqual(desk.records.get(arrived.workspaceId)!.folderPath, kept.folderPath)
  assert.ok(await there(kept.folderPath!))
})

test('a half-made chat stays when its transcript cannot be read, or when an older build made it', async () => {
  const unread = await cutShort('transcript')
  unread.desk.flags.unreadable = true
  unread.desk.restart()
  await unread.desk.transfers.away(unread.chat)
  assert.equal(unread.desk.records.size, 2)

  const older = await cutShort('transcript')
  await older.desk.database.run("DELETE FROM chat_transfers WHERE direction = 'arriving'")
  older.desk.restart()
  await older.desk.transfers.away(older.chat)
  assert.equal(older.desk.records.size, 2)
})

test('a stop while a chat comes back leaves the worktree that it had left, and the chat in it', async () => {
  const { laptop, desk } = await setup()
  const chat = laptop.newChat()
  await laptop.say(chat, 'Hello')
  await writeFile(join(laptop.root, 'wip.txt'), 'unsaved')
  const out = await move(laptop, desk, chat)
  await settledTurns(desk, 1)
  await until(() => {
    const listed = desk.runtime.listSessions()
    return listed.ok && listed.sessions.every((session) => session.phase !== 'running')
  })
  const begun = await desk.transfers.begin(out.chat, laptop.place)
  assert.ok(begun.ok, JSON.stringify(begun))
  const { transferId, bytes } = begun.value
  await carry(desk, laptop, transferId, bytes)
  laptop.stop.at = 'workspace'
  void laptop.transfers.arrive({ transferId, bytes, workspaceId: 'project', from: desk.place })
  await until(() => laptop.stop.reached)
  const half = [...laptop.records.values()].at(-1)!
  assert.equal(await realpath(half.folderPath!), await realpath(laptop.root), 'the old worktree was taken up again')

  laptop.restart()
  await laptop.transfers.away(chat)
  assert.deepEqual([...laptop.records.keys()], ['project', 'chat'])
  assert.equal(await readFile(join(laptop.root, 'wip.txt'), 'utf8'), 'unsaved')
  assert.equal(await git(laptop.root, 'branch', '--show-current'), 'feat/x')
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
  assert.deepEqual(await desk.database.all('SELECT * FROM chat_transfers'), [])

  assert.ok((await laptop.transfers.cancel(chat)).ok)
  assert.ok((await laptop.say(chat, 'Go on'))?.ok)
  assert.equal(laptop.sent.at(-1)!.message, 'Go on')
})

test('a chat that is kept here can be kept again when the first try did not reach its transcript', async () => {
  const { laptop, desk } = await setup()
  const chat = laptop.newChat()
  await laptop.say(chat, 'Hello')
  assert.ok((await laptop.transfers.begin(chat, desk.place)).ok)
  laptop.flags.failMark = true
  await assert.rejects(laptop.transfers.cancel(chat))
  laptop.flags.failMark = false

  assert.ok((await laptop.transfers.cancel(chat)).ok)
  const marks = (await laptop.read(chat)).filter((event) => event.type === 'chat_transferred')
  assert.deepEqual(
    marks.map((event) => event.payload?.state),
    ['moving', 'stayed'],
  )
  assert.ok((await laptop.say(chat, 'Go on'))?.ok)
})

/** A chat whose "Keep it here" was cut short once the chat said that it stays, before the move was forgotten. */
async function cutShortStay() {
  const { laptop, desk } = await setup()
  const chat = laptop.newChat()
  await laptop.say(chat, 'Hello')
  const begun = await laptop.transfers.begin(chat, desk.place)
  assert.ok(begun.ok)
  laptop.stop.at = 'stayed'
  void laptop.transfers.cancel(chat)
  await until(() => laptop.stop.reached)
  return { laptop, desk, chat, transferId: begun.value.transferId }
}

test('a chat that says that it stays takes messages after a restart, though its move was not forgotten yet', async () => {
  const { laptop, chat } = await cutShortStay()
  assert.match((await laptop.transfers.away(chat)) ?? '', /on its way to desk/u)
  laptop.restart()
  assert.equal(await laptop.transfers.away(chat), null)
  assert.ok((await laptop.say(chat, 'Go on'))?.ok)
  assert.deepEqual(await laptop.database.all('SELECT * FROM chat_transfers'), [])
})

test('a restart never frees a chat that is moving or has moved, whatever an earlier try said', async () => {
  const { laptop, desk, chat, transferId } = await cutShortStay()
  // The same move is begun again, so that "stays" is no longer the last word.
  const again = await laptop.transfers.begin(chat, desk.place)
  assert.ok(again.ok)
  assert.equal(again.value.transferId, transferId)
  laptop.restart()
  assert.match((await laptop.transfers.away(chat)) ?? '', /on its way to desk/u)

  // It arrives, and the first machine stops with "moved" in the chat and "moving" in its own note.
  laptop.stop.at = 'moved'
  void laptop.transfers.finish(transferId, { ...desk.place, workspaceId: 'there', agentId: 'there' })
  await until(() => laptop.stop.reached)
  laptop.restart()
  assert.match((await laptop.transfers.away(chat)) ?? '', /on its way to desk/u)
  assert.ok((await laptop.transfers.finish(transferId, desk.place)).ok)
  laptop.restart()
  assert.match((await laptop.transfers.away(chat)) ?? '', /went to desk/u)
})

test('a restart leaves a chat locked when what it says last cannot be read', async () => {
  const { laptop, chat } = await cutShortStay()
  laptop.flags.unreadable = true
  laptop.restart()
  assert.match((await laptop.transfers.away(chat)) ?? '', /on its way to desk/u)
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

test("a project's chat stays with its project", async () => {
  const { laptop, desk } = await setup()
  const chat = laptop.newChat()
  await laptop.say(chat, 'Hello')
  laptop.flags.project = true
  const refused = await laptop.transfers.begin(chat, desk.place)
  assert.ok(!refused.ok && refused.code === 'conflict')
  assert.match(refused.message, /belongs to this machine/u)
  assert.ok((await laptop.say(chat, 'Go on'))?.ok)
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

/** The paths that the chat's messages attach, in order. */
const attachedIn = (events: readonly ConversationEvent[]) =>
  events.flatMap((event) =>
    event.type === 'user_message'
      ? ((event.payload?.files ?? []) as Array<{ path: string }>).map(({ path }) => path)
      : [],
  )

test('a chat whose agent waits for a password moves once it is answered, and the agent is told to ask again there', async () => {
  const { laptop, desk } = await setup()
  const chat = laptop.newChat()
  await laptop.say(chat, 'Look at this')
  laptop.flags.secretAsked = true
  const refused = await laptop.transfers.begin(chat, desk.place)
  // The client waits on `busy`, as it does for an open question.
  assert.ok(!refused.ok && refused.code === 'busy', JSON.stringify(refused))
  assert.match(refused.message, /Answer the agent/u)
  assert.equal(await laptop.transfers.away(chat), null)

  laptop.flags.secretAsked = false
  await move(laptop, desk, chat)
  await settledTurns(desk, 1)
  assert.match(desk.told[0]!, /password or key .* did not come along.*ask for it again/u)
})

test('attached files go with the chat, on to the next machine and back, and the agent is told where they are', async () => {
  const { laptop, desk } = await setup()
  const chat = laptop.newChat()
  const downloads = await mkdtemp(join(tmpdir(), 'chat-transfer-files-'))
  const pdf = join(downloads, 'plan of work.pdf')
  await writeFile(pdf, 'the plan')
  const empty = join(downloads, 'empty.txt')
  await writeFile(empty, '')
  // In the repository: one that git follows, a new one, and one that git ignores.
  await writeFile(join(laptop.root, '.gitignore'), 'private.txt\n')
  await writeFile(join(laptop.root, 'new.txt'), 'new\n')
  await writeFile(join(laptop.root, 'private.txt'), 'ignored\n')
  const inside = ['a.txt', 'new.txt', 'private.txt'].map((name) => join(laptop.root, name))
  assert.ok((await laptop.say(chat, 'Read these', false, [pdf, empty, ...inside]))?.ok)
  assert.ok((await laptop.say(chat, 'And this again', false, [pdf]))?.ok)

  const out = await move(laptop, desk, chat)
  await settledTurns(desk, 1)
  assert.equal(out.missing, undefined)
  const [plan, nothing, tracked, untracked, ignored, again] = attachedIn(await desk.read(out.chat))
  const checkout = await realpath(desk.records.get(out.chat.workspaceId)!.folderPath!)
  assert.equal(basename(plan!), 'plan of work.pdf')
  assert.equal(await readFile(plan!, 'utf8'), 'the plan')
  assert.equal(again, plan)
  assert.equal(await readFile(nothing!, 'utf8'), '')
  assert.equal(tracked, join(checkout, 'a.txt'))
  assert.equal(untracked, join(checkout, 'new.txt'))
  assert.equal(await readFile(ignored!, 'utf8'), 'ignored\n')
  // Only the three that git does not carry are kept beside the work, each noted as this chat's.
  const kept = await desk.kept()
  assert.equal(kept.length, 3)
  assert.ok(kept.every((folder) => uploadStillSent(folder)))
  assert.ok(desk.sent[0]!.before!.includes(`Attached file "plan of work.pdf": ${plan}`))

  // Back again, with the first machine's own copy gone.
  await rm(downloads, { recursive: true })
  const back = await move(desk, laptop, out.chat)
  await settledTurns(laptop, 3)
  assert.equal(back.missing, undefined)
  const home = attachedIn(await laptop.read(back.chat))
  assert.equal(await readFile(home[0]!, 'utf8'), 'the plan')
  assert.equal(home[2], join(await realpath(laptop.root), 'a.txt'))
  assert.equal(await readFile(home[4]!, 'utf8'), 'ignored\n')
})

test('a file that is gone, a folder, a link or too large stays behind and is named, and the chat still moves', async () => {
  const { laptop, desk } = await setup()
  const chat = laptop.newChat()
  const downloads = await mkdtemp(join(tmpdir(), 'chat-transfer-files-'))
  const at = (name: string) => join(downloads, name)
  await writeFile(at('kept.txt'), 'kept')
  await mkdir(at('folder'))
  await symlink(at('kept.txt'), at('link.txt'))
  await writeFile(at('large.mov'), '')
  await truncate(at('large.mov'), 25 * 1024 * 1024 + 1)
  const windows = 'C:\\Users\\dev\\notes.docx'
  const names = ['gone.pdf', 'folder', 'link.txt', 'large.mov', 'kept.txt']
  assert.ok((await laptop.say(chat, 'Read these', false, [...names.map(at), windows]))?.ok)

  const out = await move(laptop, desk, chat)
  await settledTurns(desk, 1)
  assert.deepEqual(out.missing, ['gone.pdf', 'folder', 'link.txt', 'large.mov', 'notes.docx'])
  assert.match(desk.told[0]!, /did not come along, so nothing is at their paths: "gone\.pdf", "folder"/u)
  // The messages still show them, at paths where no other file of this machine is.
  const paths = attachedIn(await desk.read(out.chat))
  assert.deepEqual(
    paths.map((path) => basename(path)),
    [...names, 'notes.docx'],
  )
  for (const path of paths) {
    assert.ok(path.startsWith(desk.dataDir))
    assert.equal(await there(path), basename(path) === 'kept.txt')
  }
  await rm(downloads, { recursive: true })
})

test('only the files of the person’s own messages are read', async () => {
  const { laptop, desk } = await setup()
  const chat = laptop.newChat()
  const secret = join(laptop.dataDir, 'secret.txt')
  await writeFile(secret, 'secret')
  const started = await laptop.runtime.startSession({
    ...chat,
    workspaceRoot: laptop.root,
    providerId: PROVIDER,
    modelId: 'model',
  })
  assert.ok(started.ok)
  const sent = await laptop.runtime.sendTurn({
    sessionId: started.session.sessionId,
    message: `Look at ${secret}`,
    files: [{ path: secret }],
    origin: { kind: 'studio', reason: 'agent-notice' },
  })
  assert.ok(sent.ok)
  const out = await move(laptop, desk, chat)
  await settledTurns(desk, 1)
  assert.deepEqual(out.missing, ['secret.txt'])
  assert.deepEqual(await desk.kept(), [])
})

/** A move whose package is changed on its way, as a machine that is not to be trusted could send it. */
async function moveChanged(
  from: Machine,
  to: Machine,
  change: (manifest: TransferManifest) => TransferManifest,
  attached: string,
) {
  const begun = await from.transfers.begin({ workspaceId: 'chat', agentId: 'agent' }, to.place)
  assert.ok(begun.ok)
  const { transferId } = begun.value
  const dir = await mkdtemp(join(tmpdir(), 'chat-transfer-changed-'))
  const [bundle, bytesOf, changed] = ['bundle', 'files', 'package'].map((name) => join(dir, name)) as [
    string,
    string,
    string,
  ]
  const { manifest } = await readTransferPackage(
    join(from.dataDir, 'chat-transfers', `${transferId}.out.package`),
    bundle,
  )
  await writeFile(bytesOf, attached)
  const bytes = await writeTransferPackage(changed, change(manifest), bytesOf, bundle)
  assert.ok((await to.transfers.receive(transferId, 0, await readFile(changed))).ok)
  const arrived = await to.transfers.arrive({ transferId, bytes, workspaceId: 'project', from: from.place })
  await rm(dir, { recursive: true })
  return arrived
}
const attaching = (manifest: TransferManifest, paths: string[]) =>
  manifest.events.map((event) =>
    event.type === 'user_message'
      ? { ...event, payload: { ...event.payload, files: paths.map((path) => ({ path })) } }
      : event,
  )

test('no path in a package decides where a file is written, or which file here a message names', async () => {
  const { laptop, desk } = await setup()
  await laptop.say(laptop.newChat(), 'Hello')
  await writeFile(join(desk.root, '..', 'outside.txt'), 'the desk’s own')
  const carried = [
    'C:\\Users\\dev\\Documents\\plan.pdf',
    '\\\\server\\share\\..\\..\\con.txt',
    '/Users/dev/../../etc/..',
    join(desk.root, 'a.txt'),
  ]
  const inWork = [
    { path: 'C:\\repo\\a.txt', place: 'a.txt' },
    { path: '/repo/up', place: '../../outside.txt' },
    { path: '/repo/full', place: join(desk.root, 'a.txt') },
    { path: '/repo/link', place: 'way-out/outside.txt' },
  ]
  // A link in the work itself, which git carries as it is.
  await symlink(join(desk.root, '..'), join(laptop.root, 'way-out'))
  const arrived = await moveChanged(
    laptop,
    desk,
    (manifest) => ({
      ...manifest,
      events: attaching(manifest, [...carried, ...inWork.map(({ path }) => path), '/etc/hosts']),
      files: [...carried.map((path) => ({ path, bytes: 2 })), { path: '/not/attached', bytes: 2 }],
      inWork,
    }),
    '0011223344',
  )
  assert.ok(arrived.ok, JSON.stringify(arrived))
  await settledTurns(desk, 1)
  assert.deepEqual(arrived.value.missingFiles, ['up', 'full', 'link', 'hosts'])

  const paths = attachedIn(await desk.read(arrived.value))
  const kept = await desk.kept()
  assert.equal(kept.length, carried.length)
  assert.deepEqual(
    paths.slice(0, 4).map((path) => basename(path)),
    ['plan.pdf', '_con.txt', 'upload', 'a.txt'],
  )
  for (const [index, path] of paths.slice(0, 4).entries()) {
    assert.ok(kept.includes(join(path, '..')), path)
    assert.equal(await readFile(path, 'utf8'), `${index}${index}`)
  }
  const checkout = await realpath(desk.records.get(arrived.value.workspaceId)!.folderPath!)
  assert.equal(paths[4], join(checkout, 'a.txt'))
  for (const path of paths.slice(5)) assert.ok(path.startsWith(desk.dataDir) && !(await there(path)), path)
  assert.equal(await readFile(join(desk.root, 'a.txt'), 'utf8'), 'one\n')
})

test('a package whose files are larger than it says, or than a move takes, is refused', async () => {
  for (const files of [
    [{ path: '/a', bytes: 25 * 1024 * 1024 + 1 }],
    [{ path: '/a', bytes: -1 }],
    [
      { path: '/a', bytes: 1 },
      { path: '/a', bytes: 1 },
    ],
  ]) {
    const { laptop, desk } = await setup()
    await laptop.say(laptop.newChat(), 'Hello')
    const arrived = await moveChanged(laptop, desk, (manifest) => ({ ...manifest, files }), 'ab').catch(() => null)
    assert.ok(!arrived?.ok)
    assert.deepEqual(await desk.kept(), [])
  }
})

test('a move that fails after its files were placed leaves none of them', async () => {
  const { laptop, desk } = await setup()
  const chat = laptop.newChat()
  const file = join(laptop.dataDir, 'notes.txt')
  await writeFile(file, 'notes')
  await laptop.say(chat, 'Read this', false, [file])
  const begun = await laptop.transfers.begin(chat, desk.place)
  assert.ok(begun.ok)
  const { transferId, bytes } = begun.value
  assert.deepEqual(await readdir(join(laptop.dataDir, 'chat-transfers')), [`${transferId}.out.package`])
  await carry(laptop, desk, transferId, bytes)
  const input = { transferId, bytes, workspaceId: 'project', from: laptop.place }
  const receive = desk.runtime.receiveTranscript.bind(desk.runtime)
  let placed = 0
  desk.runtime.receiveTranscript = async () => {
    placed = (await desk.kept()).length
    return { ok: false, message: 'The disk is full.' }
  }
  assert.ok(!(await desk.transfers.arrive(input)).ok)
  assert.equal(placed, 1)
  assert.deepEqual(await desk.kept(), [])

  // Asked again, it arrives with its file.
  desk.runtime.receiveTranscript = receive
  const arrived = await desk.transfers.arrive(input)
  assert.ok(arrived.ok && !arrived.value.missingFiles)
  assert.equal((await desk.kept()).length, 1)
  await settledTurns(desk, 1)
})

test('a machine keeps the uploads of a chat that it holds, wherever the chat went, until that chat is deleted there', async () => {
  const { laptop, desk } = await setup()
  const chat = laptop.newChat()
  const uploads = createTailnetFileUploads({ root: join(laptop.dataDir, TAILNET_UPLOADS_DIRNAME) })
  const { path } = uploads.place('phone', 'plan.pdf')
  await writeFile(path, 'the plan')
  assert.ok((await laptop.say(chat, 'Read this', false, [path]))?.ok)
  const out = await move(laptop, desk, chat)
  await settledTurns(desk, 1)
  const [arrived] = await desk.kept()
  assert.ok(uploadStillSent(dirname(path)) && uploadStillSent(arrived!))

  assert.ok((await laptop.runtime.deleteTranscript({ ...chat, workspaceRoot: laptop.root })).ok)
  assert.ok(!uploadStillSent(dirname(path)) && uploadStillSent(arrived!))
  const workspaceRoot = desk.records.get(out.chat.workspaceId)!.folderPath!
  for (let tries = 0; ; tries++) {
    const deleted = await desk.runtime.deleteTranscript({ ...out.chat, workspaceRoot })
    if (deleted.ok) break
    assert.ok(tries < 200, deleted.message)
    await new Promise((done) => setTimeout(done, 10))
  }
  assert.ok(!uploadStillSent(arrived!))
})
