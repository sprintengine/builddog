import assert from 'node:assert/strict'
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, test } from 'vitest'

import { defaultAgent } from '../../shared/agent-state'
import type { ConversationSessionSummary } from '../../shared/conversation-runtime'
import type { StudioProjects } from '../../../packages/studio-protocol/src/public'
import { createProjects, type ProjectsDeps } from './projects'
import { isProjectSlug, projectSlugOf } from './projects-store'

const scratch: string[] = []
const opened: ReturnType<typeof createProjects>[] = []
afterEach(async () => {
  // One that still writes would put a file in a folder as it is removed.
  await Promise.all(opened.splice(0).map((projects) => projects.dispose()))
  for (const path of scratch.splice(0)) rmSync(path, { recursive: true, force: true })
})

type Chat = NonNullable<ReturnType<ProjectsDeps['chats']['record']>>

function setUp(root?: string, elsewhere?: ProjectsDeps['elsewhere']) {
  const base = mkdtempSync(join(tmpdir(), 'projects-'))
  scratch.push(base)
  const repository = join(base, 'acme')
  mkdirSync(repository)
  writeFileSync(join(repository, 'README.md'), 'Acme')
  const chats = new Map<string, Chat>()
  const deleted = new Set<string>()
  const sessions: ConversationSessionSummary[] = []
  const renamed: string[] = []
  const logged: string[] = []
  let refuses = ''
  let at = 1_000
  const projectsRoot = root ?? join(base, 'data', 'projects')
  const open = () => {
    const projects = createProjects({
      root: projectsRoot,
      chats: {
        record: (id) => chats.get(id) ?? null,
        records: () => [...chats.values()],
        deleted: (id) => deleted.has(id),
        sessions: (id) => sessions.filter((session) => session.workspaceId === id),
        rename: (id, name) => void renamed.push(`${id} ${name}`),
        delete: async (id) => {
          if (refuses) return { ok: false, message: refuses }
          chats.delete(id)
          deleted.add(id)
          return { ok: true }
        },
      },
      ...(elsewhere ? { elsewhere } : {}),
      log: (message) => void logged.push(message),
      now: () => (at += 1),
      gatherMs: 0,
    })
    opened.push(projects)
    return projects
  }
  const projects = open()
  const makeChat = (id: string, projectId: string) =>
    chats.set(id, { id, createdAt: at, projectId, agents: { lead: defaultAgent('lead') } })
  const session = (agentId: string, phase: ConversationSessionSummary['phase'], workspaceId = 'ws-1') => {
    sessions.push({
      sessionId: `s-${sessions.length}`,
      workspaceId,
      agentId,
      providerId: 'opencode',
      modelId: '',
      status: 'ready',
      phase,
      createdAt: 1,
      updatedAt: (at += 1),
      capabilities: {},
    } as unknown as ConversationSessionSummary)
  }
  const started = (id: string, project: string) => async () => {
    makeChat(id, project)
    return {
      ok: true as const,
      conversation: {
        workspaceId: id,
        agentId: 'lead',
        sessionId: null,
        name: 'Atlas',
        cli: 'opencode',
        providerId: 'opencode',
        modelId: '',
      },
    }
  }
  return {
    base,
    root: projectsRoot,
    repository,
    projects,
    open,
    chats,
    deleted,
    renamed,
    logged,
    session,
    makeChat,
    started,
    refuse: (why: string) => (refuses = why),
  }
}
const looks = { glyph: 'chart', hue: 210 }

test('a slug is letters, digits and dashes, whatever a project is called', () => {
  assert.equal(projectSlugOf("Acme's API"), 'acme-s-api')
  assert.equal(projectSlugOf('  Crème Brûlée  '), 'creme-brulee')
  assert.equal(projectSlugOf('../../etc/passwd'), 'etc-passwd')
  assert.equal(projectSlugOf('请求'), 'project')
  assert.equal(projectSlugOf('CON'), 'project-con')
  for (const name of ['x'.repeat(200), `${'a'.repeat(47)} b`, '...', 'nul'])
    assert.ok(isProjectSlug(projectSlugOf(name)))
  for (const bad of ['', '..', 'a/b', 'a\\b', 'A', '-a', 'a--b', 'com1']) assert.equal(isProjectSlug(bad), false)
})

test('a project is kept in a folder of its own, which a second one of its name does not share', async () => {
  const { projects, root, repository, open } = setUp()
  const first = await projects.create({ name: 'Billing', ...looks, repositories: [repository] })
  const second = await projects.create({ name: 'Billing', ...looks, repositories: [] })
  assert.ok(first.ok && second.ok)
  assert.deepEqual(readdirSync(root).sort(), ['billing', 'billing-2'])
  assert.deepEqual(first.result.project.work, { state: 'new', working: 0 })
  // The newest is first, here and once the server has started again.
  const ids = [second.result.project.id, first.result.project.id]
  assert.deepEqual(
    projects.list().projects.map((project) => project.id),
    ids,
  )
  assert.deepEqual(open().list(), projects.list())
  // On a server that kept none yet too: a client lists several servers' projects together.
  const elsewhere = await setUp().projects.create({ name: 'Billing', ...looks, repositories: [] })
  assert.ok(elsewhere.ok)
  const { createdAt, sortOrder } = elsewhere.result.project
  assert.equal(sortOrder, -createdAt)
})

test('a change leaves the folder and what a newer build wrote there, and names the chat with the project', async () => {
  const { projects, root, open, repository, started, renamed } = setUp()
  const made = await projects.create({ name: 'Billing', ...looks, repositories: [repository] })
  assert.ok(made.ok)
  const { id } = made.result.project
  const file = join(root, 'billing', 'project.json')
  writeFileSync(file, JSON.stringify({ ...JSON.parse(readFileSync(file, 'utf8')), notes: 'kept' }))
  const again = open()
  await again.startChat(id, started('ws-1', id))
  const changed = await again.update({ id, name: 'Invoices', hue: 10 })
  assert.ok(changed.ok)
  assert.deepEqual([changed.result.project.slug, changed.result.project.chatId], ['billing', 'ws-1'])
  assert.deepEqual(renamed, ['ws-1 Invoices'])
  await again.dispose()
  const kept = JSON.parse(readFileSync(file, 'utf8'))
  assert.deepEqual([kept.name, kept.hue, kept.glyph, kept.notes], ['Invoices', 10, 'chart', 'kept'])
  assert.deepEqual(await again.update({ id: 'nobody', name: 'x' }).then((done) => done.ok), false)
})

test('a repository is a folder that is there', async () => {
  const { projects, repository, root } = setUp()
  for (const path of [join(repository, 'gone'), join(repository, 'README.md'), 'acme']) {
    const refused = await projects.create({ name: 'Billing', ...looks, repositories: [path] })
    assert.equal(refused.ok ? '' : refused.code, 'not_found')
  }
  assert.equal(existsSync(root), false)
})

test('a folder that holds no project is left as it is, and never given to a new one', async () => {
  const base = mkdtempSync(join(tmpdir(), 'projects-kept-'))
  scratch.push(base)
  mkdirSync(join(base, 'billing'))
  writeFileSync(join(base, 'billing', 'project.json'), '{ "id": "p-1", ')
  mkdirSync(join(base, 'Not A Slug'))
  symlinkSync(tmpdir(), join(base, 'elsewhere'))
  const { projects, logged } = setUp(base)
  assert.deepEqual(projects.list(), { projects: [] })
  assert.equal(logged.length, 1)
  const made = await projects.create({ name: 'Billing', ...looks, repositories: [] })
  assert.equal(made.ok && made.result.project.slug, 'billing-2')
  assert.equal(readFileSync(join(base, 'billing', 'project.json'), 'utf8'), '{ "id": "p-1", ')
})

test('a project has one chat, whoever asks first, and knows it again after a crash', async () => {
  const { projects, repository, open, started, makeChat, chats, deleted } = setUp()
  const made = await projects.create({ name: 'Billing', ...looks, repositories: [repository] })
  assert.ok(made.ok)
  const { id } = made.result.project
  const [one, two] = await Promise.all([
    projects.startChat(id, (place) => {
      assert.deepEqual(place, { projectId: id, name: 'Billing', folder: repository })
      return started('ws-1', id)()
    }),
    projects.startChat(id, started('ws-2', id)),
  ])
  assert.deepEqual([one.ok, two.ok ? '' : two.code], [true, 'conflict'])
  assert.equal(projects.idOfChat('ws-1'), id)
  assert.equal(projects.ofChat({ workspaceId: 'ws-1', agentId: 'lead' })?.name, 'Billing')
  // A copy of the chat's record names the project too, and is an ordinary chat.
  makeChat('ws-copy', id)
  projects.chatsChanged()
  assert.equal(projects.idOfChat('ws-copy'), null)
  // Its chat was deleted elsewhere: the project is there, with nothing started.
  chats.clear()
  deleted.add('ws-1')
  projects.chatsChanged()
  assert.equal(projects.list().projects[0]?.chatId, undefined)
  await projects.dispose()
  // A server that stopped between making the chat and writing that down.
  makeChat('ws-3', id)
  assert.equal(open().idOfChat('ws-3'), id)
})

test('what a project says is what its chat says, and counts its threads alone', async () => {
  const { projects, started, chats, session } = setUp()
  const made = await projects.create({ name: 'Billing', ...looks, repositories: [] })
  assert.ok(made.ok)
  const { id } = made.result.project
  await projects.startChat(id, started('ws-1', id))
  const work = () => projects.list().projects[0]!.work
  assert.deepEqual(work(), { state: 'idle', working: 0 })
  chats.get('ws-1')!.agents.helper = { ...defaultAgent('helper'), subagentOf: { agentId: 'lead' } as never }
  assert.equal(projects.ofChat({ workspaceId: 'ws-1', agentId: 'helper' }), null)
  const heard: StudioProjects[] = []
  projects.onChanged((all) => heard.push(all))
  session('lead', 'running')
  projects.chatMoved('ws-1')
  projects.chatMoved('ws-other')
  await new Promise((resolve) => setTimeout(resolve, 20))
  assert.deepEqual(
    heard.map((all) => all.projects[0]!.work),
    [{ state: 'working', working: 0 }],
    'its own agent replies, and none of its threads is at work',
  )
  session('helper', 'running')
  assert.deepEqual(work(), { state: 'working', working: 1 })
  // The chat's own turn is over, and only the agent that it started works.
  session('lead', 'completed')
  assert.deepEqual(work(), { state: 'working', working: 1 })
  session('helper', 'waiting_for_input')
  assert.deepEqual(work(), { state: 'question', working: 0 })
  session('helper', 'waiting_for_approval')
  assert.deepEqual(work(), { state: 'approval', working: 0 })
  // A sub-agent's failure is its parent's to handle; the chat's own is the project's.
  session('helper', 'failed')
  assert.deepEqual(work(), { state: 'done', working: 0 })
  session('lead', 'failed')
  assert.deepEqual(work(), { state: 'failed', working: 0 })
  // A turn that ended well is done; one from before a restart is not said to be.
  session('lead', 'completed')
  assert.deepEqual(work(), { state: 'done', working: 0 })
  session('lead', 'idle')
  assert.deepEqual(work(), { state: 'idle', working: 0 })
  session('lead', 'failed')
  // An event that changes nothing that is said is told to nobody.
  projects.chatMoved('ws-1')
  await new Promise((resolve) => setTimeout(resolve, 20))
  const before = heard.length
  projects.chatMoved('ws-1')
  await new Promise((resolve) => setTimeout(resolve, 20))
  assert.equal(heard.length, before)
})

test('a deleted project takes its chat and its folder, and never a repository', async () => {
  const { projects, repository, root, started, chats, refuse } = setUp()
  const made = await projects.create({ name: 'Billing', ...looks, repositories: [repository] })
  assert.ok(made.ok)
  const { id } = made.result.project
  await projects.startChat(id, started('ws-1', id))
  refuse('An agent is still at work.')
  assert.deepEqual(await projects.delete(id), { ok: false, code: 'conflict', message: 'An agent is still at work.' })
  assert.ok(existsSync(join(root, 'billing')) && projects.list().projects.length === 1)
  refuse('')
  assert.deepEqual(await projects.delete(id), { ok: true, result: {} })
  assert.deepEqual([chats.size, existsSync(join(root, 'billing')), projects.list().projects], [0, false, []])
  assert.equal(readFileSync(join(repository, 'README.md'), 'utf8'), 'Acme')
  assert.equal((await projects.delete(id)).ok, false)
})

/** The start of a PNG of this size, which is what its server reads of it, with something of its own after. */
function png(width: number, height = width, mark = 'mark') {
  const head = Buffer.alloc(33)
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(head)
  head.writeUInt32BE(13, 8)
  head.write('IHDR', 12)
  head.writeUInt32BE(width, 16)
  head.writeUInt32BE(height, 20)
  return { dataBase64: Buffer.concat([head, Buffer.from(mark)]).toString('base64') }
}
const picturesIn = (folder: string) => readdirSync(folder).filter((name) => name.startsWith('picture-'))

test('a picture is kept beside its project over a restart, and goes when it is replaced, taken away or deleted', async () => {
  const { projects, root, open } = setUp()
  const folder = join(root, 'billing')
  const made = await projects.create({ name: 'Billing', ...looks, repositories: [], picture: png(320) })
  assert.ok(made.ok)
  const { id, picture: first } = made.result.project
  assert.ok(first)
  assert.deepEqual(await projects.picture({ id, picture: first }), { ok: true, result: png(320) })
  assert.equal(JSON.stringify(projects.list()).includes(png(320).dataBase64), false, 'the list names it and no more')

  const again = open()
  assert.equal(again.list().projects[0]?.picture, first)
  assert.deepEqual(await again.picture({ id, picture: first }), { ok: true, result: png(320) })
  // A change to something else leaves it.
  await again.update({ id, name: 'Invoices' })
  assert.equal(again.list().projects[0]?.picture, first)

  // Two at once: the last one stands, and leaves nothing of the others.
  await Promise.all([
    again.update({ id, picture: png(320, 320, 'second') }),
    again.update({ id, picture: png(320, 320, 'third') }),
  ])
  const { picture: third } = again.list().projects[0]!
  assert.deepEqual(picturesIn(folder), [`picture-${third}.png`])
  assert.deepEqual(await again.picture({ id, picture: third! }), { ok: true, result: png(320, 320, 'third') })
  assert.equal((await again.picture({ id, picture: first })).ok, false, 'the one before is gone')
  // The same one again is still there after it.
  await again.update({ id, picture: png(320, 320, 'third') })
  assert.deepEqual(picturesIn(folder), [`picture-${third}.png`])

  const bare = await again.update({ id, picture: null })
  assert.ok(bare.ok)
  assert.deepEqual(['picture' in bare.result.project, picturesIn(folder)], [false, []])
  assert.deepEqual([bare.result.project.glyph, bare.result.project.hue], [looks.glyph, looks.hue])

  await again.update({ id, picture: png(320) })
  await again.delete(id)
  assert.equal(existsSync(folder), false)
})

test('a picture that is no small square PNG is refused, and the one before it stays', async () => {
  const { projects, root } = setUp()
  const made = await projects.create({ name: 'Billing', ...looks, repositories: [], picture: png(320) })
  assert.ok(made.ok)
  const { id, picture } = made.result.project
  const as64 = (bytes: string | Buffer) => ({ dataBase64: Buffer.from(bytes).toString('base64') })
  for (const [what, bad] of [
    ['live markup', as64('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>')],
    ['another kind', as64(Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0, 16, 0x4a, 0x46, 0x49, 0x46]))],
    ['nothing', as64('')],
    ['not square', png(320, 200)],
    ['too many pixels', png(4_000)],
    ['too many bytes', png(320, 320, 'x'.repeat(512 * 1024))],
  ] as const) {
    const refused = await projects.update({ id, picture: bad })
    assert.deepEqual([what, refused.ok ? '' : refused.code], [what, 'invalid_params'])
    assert.equal((await projects.create({ name: 'Other', ...looks, repositories: [], picture: bad })).ok, false, what)
  }
  assert.deepEqual(readdirSync(root), ['billing'], 'a refused one makes no project')
  assert.equal(projects.list().projects[0]?.picture, picture)
  assert.deepEqual(picturesIn(join(root, 'billing')), [`picture-${picture}.png`])
})

test('a picture whose file is gone is said to be, and the project stays', async () => {
  const { projects, root } = setUp()
  const made = await projects.create({ name: 'Billing', ...looks, repositories: [], picture: png(320) })
  assert.ok(made.ok)
  const { id, picture } = made.result.project
  rmSync(join(root, 'billing', `picture-${picture}.png`))
  const gone = await projects.picture({ id, picture: picture! })
  assert.equal(gone.ok ? '' : gone.code, 'not_found')
  assert.equal(projects.list().projects[0]?.glyph, looks.glyph)
})

const far = (agentId: string, chatId = `far-${agentId}`) => ({
  agentId,
  place: { environmentId: 'env-build', chatId, machine: 'build-box' },
  agent: { name: agentId, subagentOf: { agentId: 'lead', startedAt: 1, task: 'x' } },
  launchId: `launch-${agentId}`,
  heard: { seq: 0, from: 0 },
})

test('a project lists its threads on other machines, keeps them, and counts them in what it says', async () => {
  const phases: Record<string, ConversationSessionSummary['phase']> = { one: 'running' }
  const { projects, open, started } = setUp(undefined, {
    sessions: () => Object.entries(phases).map(([agentId, phase]) => ({ agentId, phase, status: 'active' }) as never),
    remove: async () => undefined,
  })
  const made = await projects.create({ name: 'Billing', ...looks, repositories: [] })
  assert.ok(made.ok)
  const { id } = made.result.project
  assert.equal(projects.elsewhere.add('ws-1', far('one') as never), false, 'no project has that chat')
  await projects.startChat(id, started('ws-1', id))
  assert.ok(projects.elsewhere.add('ws-1', far('one') as never))
  assert.ok(projects.elsewhere.add('ws-1', far('two', '') as never))
  // One whose chat is still to be made is known by its agent: its machine lists the chat before the id is heard.
  assert.deepEqual(projects.list().projects[0]!.threadsElsewhere, [
    { environmentId: 'env-build', chatId: 'far-one', agentId: 'one' },
    { environmentId: 'env-build', chatId: '', agentId: 'two' },
  ])
  assert.deepEqual(projects.list().projects[0]!.work, { state: 'working', working: 1 })
  phases.one = 'waiting_for_input'
  assert.equal(projects.list().projects[0]!.work.state, 'question')
  assert.deepEqual(projects.elsewhere.chats(), ['ws-1'])
  assert.equal(projects.elsewhere.set('ws-1', 'nobody', null), false)
  await projects.dispose()
  assert.deepEqual(
    open()
      .elsewhere.of('ws-1')
      .map((thread) => thread.agentId),
    ['one'],
    'one that was never made, with nothing to make it from, is not brought back',
  )
})

test('a deleted project asks for its chats on other machines to go, and so does a project whose chat went', async () => {
  const removed: string[][] = []
  const listed: (string[] | undefined)[] = []
  const { projects, root, started, chats, deleted } = setUp(undefined, {
    sessions: () => [],
    remove: async (chatId, threads) => {
      removed.push([chatId, ...threads.map((thread) => thread.agentId)])
      listed.push(projects.list().projects[0]?.threadsElsewhere?.map((thread) => thread.agentId))
    },
  })
  const made = await projects.create({ name: 'Billing', ...looks, repositories: [] })
  assert.ok(made.ok)
  const { id } = made.result.project
  await projects.startChat(id, started('ws-1', id))
  projects.elsewhere.add('ws-1', far('one') as never)
  chats.clear()
  deleted.add('ws-1')
  projects.chatsChanged()
  await new Promise((resolve) => setTimeout(resolve, 0))
  assert.deepEqual(removed, [['ws-1', 'one']])
  await projects.startChat(id, started('ws-2', id))
  assert.deepEqual(projects.elsewhere.of('ws-2'), [])
  projects.elsewhere.add('ws-2', far('two') as never)
  assert.ok((await projects.delete(id)).ok)
  assert.deepEqual(removed.slice(1), [['ws-2', 'two']])
  assert.deepEqual(listed.at(-1), ['two'], 'its own until it goes, and not an ordinary chat meanwhile')
  assert.equal(existsSync(join(root, 'billing')), false)
})

test('the steps of a turn on another machine are no write each, and go with the next change or a clean stop', async () => {
  const { projects, root, started } = setUp()
  const made = await projects.create({ name: 'Billing', ...looks, repositories: [] })
  assert.ok(made.ok)
  const { id } = made.result.project
  await projects.startChat(id, started('ws-1', id))
  const summary = { sessionId: 's', phase: 'running', updatedAt: 1, currentToolTitle: 'Read a file' }
  const thread = { ...far('one'), summary }
  projects.elsewhere.add('ws-1', thread as never)
  await projects.elsewhere.written()
  const file = join(root, 'billing', 'project.json')
  const onDisk = () => JSON.parse(readFileSync(file, 'utf8')).elsewhere[0]
  const settled = () => new Promise((resolve) => setTimeout(resolve, 60))
  const set = (next: object) => assert.ok(projects.elsewhere.set('ws-1', 'one', next as never))
  assert.equal(onDisk().summary.updatedAt, 1)

  const step = (updatedAt: number) => ({
    ...thread,
    summary: { ...summary, updatedAt, currentToolTitle: `Step ${updatedAt}`, lastAssistantTail: `Said ${updatedAt}` },
  })
  for (let at = 2; at < 10; at += 1) set(step(at))
  await settled()
  assert.equal(onDisk().summary.updatedAt, 1, 'nothing was written for the steps')
  assert.equal(projects.elsewhere.of('ws-1')[0]!.summary!.updatedAt, 9, 'and everyone reads them at once')

  // How far it was heard is what a restart goes on from. It is written, with the steps before it.
  set({ ...step(9), heard: { seq: 7, from: 0 } })
  await settled()
  assert.deepEqual([onDisk().heard.seq, onDisk().summary.updatedAt], [7, 9])
  // So is a phase that moved together with a step.
  const asks = { ...step(10), heard: { seq: 7, from: 0 } }
  set({ ...asks, summary: { ...asks.summary, phase: 'waiting_for_input' } })
  await settled()
  assert.equal(onDisk().summary.phase, 'waiting_for_input')

  set({ ...asks, summary: { ...asks.summary, phase: 'waiting_for_input', updatedAt: 11 } })
  await settled()
  assert.equal(onDisk().summary.updatedAt, 10)
  await projects.dispose()
  assert.equal(onDisk().summary.updatedAt, 11, 'a clean stop leaves nothing behind')
})
