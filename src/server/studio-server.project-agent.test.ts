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
  const link = (id: string) => new RegExp(`\\]\\(builddog://chat/[^)]*agent=${id}\\)`, 'u')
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

    // One more than run at once: the ninth waits, and starts as one of them ends.
    const many = Array.from({ length: 9 }, (_, n) => `Part ${n + 1} :: !work ${n === 0 ? 6 : 12}`)
    await say(owner, key, `!thread ${many.join(' ;; ')}`)
    await until('the ninth waits', async () => standing(threads()).includes('Part 9: queued'))
    assert.equal(standing(threads()).filter((each) => /Part .*: (working|starting)/u.test(each)).length, 8)
    await until('the ninth starts', async () => /working|completed/u.test(standing(threads()).at(-1) ?? ''))
    // The person stops the project's chat itself: its threads work on.
    await owner.request('conversation.interrupt', { key, commandId: 'stop' } as never).catch(() => undefined)
    assert.ok(!standing(threads()).some((each) => each.endsWith('stopped')), standing(threads()).join(', '))
    assert.ok(launch)
  })
  await withServer('one', variables, async (owner) => {
    const threads = threadsOf(owner, key)
    await until('the threads are listed again', async () => threads().length === 11)
    await say(owner, key, '!told')
    const told = await until('it is told where everything stands', async () =>
      (await said(owner, key)).find((text) => text.includes('<project-memory>')),
    )
    assert.match(told, /- Checkout uses Stripe/u)
    assert.match(told, /\[Fix tax\]\(builddog:[^\n]*completed/u)
    assert.match(told, /\[Plan the launch\][^\n]*artifacts: \[Launch plan\]\(builddog:\/\/artifact/u)
  })
}, 180_000)
