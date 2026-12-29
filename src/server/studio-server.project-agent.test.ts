import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { delimiter, join } from 'node:path'
import { test } from 'vitest'

import type { StudioClient } from '../../packages/client-runtime/src/public'
import type { ConversationSubagent } from '../../packages/conversation-protocol/src/public'
import { readProjectThreadTask } from '../shared/project-thread'
import { ownedServers } from './studio-server.test-helper'

// The agent of a project, end to end on a server with no window, with the
// stand-in agent CLI of tests/docker/bin, whose messages make it use BuildDog's
// own tools: it hands work to threads, hears back from them, writes notes and
// is told of it all again when its session starts anew.

const { withServer, scratch } = ownedServers('project-agent')
const AGENTS = join(__dirname, '..', '..', 'tests', 'docker', 'bin')

async function until<T>(what: string, read: () => Promise<T | null | undefined | false>): Promise<T> {
  for (const start = Date.now(); Date.now() - start < 40_000;) {
    const value = await read()
    if (value) return value
    await new Promise((resolve) => setTimeout(resolve, 100))
  }
  throw new Error(`It never happened: ${what}`)
}

type Key = { workspaceId: string; agentId: string }
let sends = 0
const say = (owner: StudioClient, key: Key, text: string) =>
  owner.request('conversation.send', { key, commandId: `say-${process.pid}-${++sends}`, message: text } as never)

type Event = { type: string; payload: { text?: string } }
/** What was sent to a chat and, joined, what its agent said, in order. */
async function said(owner: StudioClient, key: Key): Promise<string[]> {
  const { page } = await owner.request('conversation.loadEarlier', { key, beforeCursor: 1_000_000 } as never)
  const texts: string[] = []
  let open = false
  for (const { type, payload } of page.events as Event[]) {
    const words = payload.text ?? ''
    if (type === 'user_message') texts.push(words)
    if (type === 'content_delta') texts.push(open ? texts.pop()! + words : words)
    open = type === 'content_delta'
  }
  return texts
}

/** The threads of a project's chat as a window follows them. */
function threadsOf(owner: StudioClient, key: Key): () => ConversationSubagent[] {
  let threads: ConversationSubagent[] = []
  owner.subscribe('conversation.subagents', { key }, { onPayload: (frame) => void (threads = frame.subagents) })
  return () => threads
}
const standing = (threads: ConversationSubagent[]) => threads.map(({ title, status }) => `${title}: ${status}`)

test('a project’s agent hands work out, hears back, and is told of it again in the next run', async () => {
  const variables = { PATH: [AGENTS, process.env.PATH].join(delimiter) }
  const link = (id: string) => new RegExp(`\\]\\(builddog://chat/[^)]*agent=${id}[&)]`, 'u')
  let key: Key = { workspaceId: '', agentId: '' }
  await withServer('one', variables, async (owner) => {
    const repository = join(scratch(), 'one', 'acme')
    mkdirSync(repository)
    writeFileSync(join(repository, 'README.md'), 'Acme')
    const git = (...args: string[]) => execFileSync('git', ['-C', repository, ...args], { stdio: 'pipe' })
    git('init', '-b', 'main')
    git('add', '.')
    git('-c', 'user.name=Dev', '-c', 'user.email=dev@example.com', 'commit', '-m', 'First')
    const { project } = await owner.request('projects.create', {
      commandId: 'make',
      name: 'Storefront',
      glyph: 'chart',
      hue: 20,
      repositories: [repository],
    })
    const { conversation } = await owner.request('conversation.create', {
      projectId: project.id,
      cli: 'opencode',
      prompt: '!told',
      commandId: 'first',
    })
    key = { workspaceId: conversation.workspaceId, agentId: conversation.agentId }
    const reply = (what: string, words: RegExp) =>
      until(what, async () => (await said(owner, key)).find((text) => words.test(text)))
    await reply('it is told whose agent it is', /You are the agent of the project "Storefront"/u)
    assert.equal((await said(owner, key))[0], '!told', 'what it is told is not shown as the person’s words')

    const threads = threadsOf(owner, key)

    // Two small tasks at once, each in a worktree of its own.
    await say(owner, key, '!thread Fix tax :: !told ;; Plan the launch :: !artifact document')
    const handed = await reply('it links the threads that it started', /I handed this out/u)
    const [tax, launch] = await until('both threads end', async () => {
      const now = threads()
      return now.length === 2 && now.every(({ status }) => status === 'completed') && now
    })
    assert.match(handed, link(tax!.agentId))
    const [task, report] = await said(owner, tax!)
    assert.deepEqual(readProjectThreadTask(task!), {
      project: 'Storefront',
      asked: ['!thread Fix tax :: !told ;; Plan the launch :: !artifact document'],
      repository,
      buildsOn: [],
      task: '!told',
    })
    assert.match(report!, /You are a thread of the project "Storefront"/u)
    await reply('it hears back from a thread', /^\[BuildDog\] [\s\S]*It is ready to look at/u)
    assert.match(git('worktree', 'list').toString(), /fix-tax/u)

    await say(owner, key, '!note Checkout uses Stripe')
    await reply('the note is written', /I wrote that down/u)
    const notes = join(scratch(), 'one', 'data', 'projects', 'storefront', 'notes.md')
    assert.equal(readFileSync(notes, 'utf8'), '## Decisions\n- Checkout uses Stripe\n')
    assert.ok(existsSync(join(repository, 'README.md')))

    // A thread's row says what it asks, how far it is and the branch cut for it.
    await say(owner, key, '!thread Pick a provider :: !question payment ;; Slow job :: !work 8')
    const row = (title: string) => threads().find((each) => each.title === title)
    const asking = await until('the thread asks', async () => {
      const now = row('Pick a provider')
      return now?.status === 'needs_input' && now.waitingFor ? now : null
    })
    assert.equal(asking.waitingFor, 'Which payment provider should checkout use?')
    assert.match(asking.branch ?? '', /pick-a-provider/u)
    const busy = await until('the thread is part way', async () => {
      const now = row('Slow job')
      return now?.tasks && now.tasks.done > 0 && now
    })
    assert.equal(busy.tasks?.total, 4)
    assert.ok(busy.tasks?.current)
    await until('the slow job ends', async () => row('Slow job')?.status === 'completed')
    assert.deepEqual(row('Slow job')?.tasks, { done: 4, total: 4 })
    await owner.request('conversation.interrupt', { key: asking, commandId: 'skip' } as never)
    await until('the question goes with its turn', async () => row('Pick a provider')?.waitingFor === undefined)
    const eventsOf = async (chat: Key) =>
      (await owner.request('conversation.loadEarlier', { key: chat, beforeCursor: 1_000_000 } as never)).page
        .events as { type: string; payload: Record<string, unknown> }[]
    const kept = async () => (await eventsOf(key)).filter((each) => each.type === 'subagent_answered')
    assert.deepEqual(await kept(), [], 'a question that nobody answered leaves nothing behind')

    // Asked again and answered, the question stays in the project's own chat with its answer.
    // The send is answered as its turn ends, which waits on the question.
    const sent = say(owner, asking, '!question payment')
    const requestId = await until('it asks again', async () => {
      const asks = (await eventsOf(asking)).filter((each) => each.type === 'approval_requested')
      return asks.length === 2 && String(asks[1]!.payload.requestId)
    })
    await owner.request('conversation.answerQuestion', {
      key: asking,
      commandId: 'answer',
      requestId,
      answers: { 'Which payment provider should checkout use?': 'Stripe (Recommended)' },
    } as never)
    const [answered] = await until('the answer is kept', async () => {
      const now = await kept()
      return now.length > 0 && now
    })
    await sent
    assert.equal(answered!.payload.name, 'Pick a provider')
    assert.equal(answered!.payload.subagentId, asking.agentId)
    assert.deepEqual(answered!.payload.answers, {
      'Which payment provider should checkout use?': 'Stripe (Recommended)',
    })

    // One more than run at once: the ninth waits, and starts as one of them ends.
    // They are handed out one after another, each once its worktree is cut, so the
    // first works long enough to be at it still when the ninth is handed out.
    const many = Array.from({ length: 9 }, (_, n) => `Part ${n + 1} :: !work 20`)
    await say(owner, key, `!thread ${many.join(' ;; ')}`)
    await until('the ninth waits', async () => standing(threads()).includes('Part 9: queued'))
    assert.equal(standing(threads()).filter((each) => /Part .*: (working|starting)/u.test(each)).length, 8)
    await until('the ninth starts', async () => /working|completed/u.test(standing(threads()).at(-1) ?? ''))
    // The person stops the project's chat itself: its threads work on.
    await owner.request('conversation.interrupt', { key, commandId: 'stop' } as never).catch(() => undefined)
    const parts = standing(threads()).filter((each) => each.startsWith('Part '))
    assert.ok(!parts.some((each) => each.endsWith('stopped')), parts.join(', '))
    assert.ok(launch)
  })
  await withServer('one', variables, async (owner) => {
    const threads = threadsOf(owner, key)
    await until('the threads are listed again', async () => threads().length === 13)
    await say(owner, key, '!told')
    const told = await until('it is told where everything stands', async () =>
      (await said(owner, key)).find((text) => text.includes('<project-memory>')),
    )
    assert.match(told, /- Checkout uses Stripe/u)
    assert.match(told, /\[Fix tax\]\(builddog:[^\n]*completed/u)
    assert.match(told, /\[Plan the launch\][^\n]*artifacts: \[Launch plan\]\(builddog:\/\/artifact/u)
  })
}, 180_000)

test('threads that wait for their turn start in the next run, and go with a project that is deleted', async () => {
  const variables = { PATH: [AGENTS, process.env.PATH].join(delimiter) }
  const repository = () => join(scratch(), 'queue', 'acme')
  const git = (...args: string[]) => execFileSync('git', ['-C', repository(), ...args], { stdio: 'pipe' }).toString()
  let key: Key = { workspaceId: '', agentId: '' }
  let projectId = ''
  const parts = (name: string, count: number, seconds: number) =>
    Array.from({ length: count }, (_, n) => `${name} ${n + 1} :: !work ${seconds}`).join(' ;; ')
  await withServer('queue', variables, async (owner) => {
    mkdirSync(repository())
    writeFileSync(join(repository(), 'README.md'), 'Acme')
    git('init', '-b', 'main')
    git('add', '.')
    git('-c', 'user.name=Dev', '-c', 'user.email=dev@example.com', 'commit', '-m', 'First')
    const { project } = await owner.request('projects.create', {
      commandId: 'make',
      name: 'Queue',
      glyph: 'chart',
      hue: 20,
      repositories: [repository()],
    })
    projectId = project.id
    const { conversation } = await owner.request('conversation.create', {
      projectId,
      cli: 'opencode',
      prompt: `!thread ${parts('Part', 9, 60)}`,
      commandId: 'first',
    })
    key = { workspaceId: conversation.workspaceId, agentId: conversation.agentId }
    const threads = threadsOf(owner, key)
    await until('the ninth waits', async () => standing(threads()).includes('Part 9: queued'))
    await until('the eighth works', async () => standing(threads()).includes('Part 8: working'))
    // A message would start it without its task.
    const waiting = threads().find(({ title }) => title === 'Part 9')!
    const refused = await say(owner, waiting, 'Hurry').then(
      () => null,
      (error: Error) => error.message,
    )
    assert.match(refused ?? '', /starts by itself/u)
    assert.ok(standing(threads()).includes('Part 9: queued'))
  })
  await withServer('queue', variables, async (owner) => {
    const threads = threadsOf(owner, key)
    await until('the ninth starts by itself', async () => standing(threads()).includes('Part 9: working'))
    await say(owner, key, '!told')
    const heard = await until('it hears of the ones that the quit stopped', async () =>
      (await said(owner, key)).find((text) => text.startsWith('[BuildDog]') && text.includes('Part 1')),
    )
    assert.doesNotMatch(heard, /Part 9/u)

    await say(owner, key, `!thread ${parts('More', 9, 60)}`)
    await until('two wait', async () => standing(threads()).filter((each) => each.endsWith('queued')).length === 2)
    await until(
      'seven work',
      async () => standing(threads()).filter((each) => /^More.*working/u.test(each)).length === 7,
    )
    await owner.request('projects.delete', { id: projectId, commandId: 'delete' } as never)
    await new Promise((resolve) => setTimeout(resolve, 1_500))
    assert.doesNotMatch(git('branch', '--list'), /more-[89]/u)
    const { conversations } = await owner.request('conversation.list', {})
    assert.deepEqual(conversations, [])
  })
}, 180_000)

test('a routine that came due while the server was off runs once, and its work goes to a thread', async () => {
  const variables = { PATH: [AGENTS, process.env.PATH].join(delimiter) }
  const file = join(scratch(), 'two', 'data', 'projects', 'storefront', 'project.json')
  let key: Key = { workspaceId: '', agentId: '' }
  await withServer('two', variables, async (owner) => {
    const { project } = await owner.request('projects.create', {
      commandId: 'make',
      name: 'Storefront',
      glyph: 'chart',
      hue: 20,
      repositories: [],
    })
    const { conversation } = await owner.request('conversation.create', {
      projectId: project.id,
      cli: 'opencode',
      prompt: '!routine Review :: 0 9 * * 1-5 :: !thread Look at the pull requests :: !told',
      commandId: 'first',
    })
    key = { workspaceId: conversation.workspaceId, agentId: conversation.agentId }
    await until('the agent makes it', async () =>
      (await said(owner, key)).some((text) => /I set up Review/u.test(text)),
    )
    const [listed] = (await owner.request('projects.list', {})).projects
    assert.deepEqual(
      listed!.routines?.map(({ title, schedule, pausedAt, lastRun }) => [title, schedule.cron, pausedAt, lastRun]),
      [['Review', '0 9 * * 1-5', null, null]],
    )
  })
  // The computer was off at the time that it was due, a week long.
  const stored = JSON.parse(readFileSync(file, 'utf8'))
  stored.routines[0].nextAt = Date.now() - 7 * 24 * 60 * 60_000
  writeFileSync(file, JSON.stringify(stored))
  await withServer('two', variables, async (owner) => {
    const threads = threadsOf(owner, key)
    const [thread] = await until('it hands the work to a thread', async () => threads().length > 0 && threads())
    const sent = (await said(owner, key)).filter((text) => text.startsWith('[Routine: Review]'))
    assert.deepEqual(sent, ['[Routine: Review]\n\n!thread Look at the pull requests :: !told'])
    // A thread is listed before its session is up and its first message is sent.
    const first = await until('the thread is sent its task', async () => (await said(owner, thread!))[0])
    const task = readProjectThreadTask(first)
    assert.deepEqual(task?.asked, [], 'the person did not ask for this thread')
    const [routine] = (await owner.request('projects.list', {})).projects[0]!.routines!
    assert.equal(routine!.lastRun?.ok, true)
    assert.ok(routine!.nextAt! > Date.now())
    await owner.request('projects.routine.delete', {
      id: (await owner.request('projects.list', {})).projects[0]!.id,
      routineId: routine!.id,
      commandId: 'delete',
    })
    assert.equal((await owner.request('projects.list', {})).projects[0]!.routines, undefined)
  })
}, 120_000)
