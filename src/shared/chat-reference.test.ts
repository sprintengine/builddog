import { expect, test } from 'vitest'
import { chatLinkFor } from '../../packages/studio-protocol/src/chat-link'
import {
  CHAT_REFERENCE_MIME,
  chatReferenceMarkdown,
  draftAfterEdit,
  draftWithReference,
  draftWithReferenceNames,
  matchReferences,
  modelReferenceRows,
  parseModelLink,
  pullRequestReferenceRows,
  referencesForAgent,
  referenceTrigger,
  sentReferences,
  setChatReferenceDragData,
} from './chat-reference'

const ENV = 'env-here'
const at = (chatId: string) => ({ environmentId: ENV, chatId })

test("a chat's reference is a link named by its title to the chat's own address", () => {
  expect(chatReferenceMarkdown('Fix the login redirect', at('ws-123'))).toBe(
    `[Fix the login redirect](builddog://chat/${ENV}/ws-123)`,
  )
})

test('a title is flattened, cut, and kept from ending the link early', () => {
  expect(chatReferenceMarkdown('  Plan [v2]\n release \\ notes ', at('ws-1'))).toBe(
    `[Plan \\[v2\\] release \\\\ notes](${chatLinkFor(at('ws-1'))})`,
  )
  expect(chatReferenceMarkdown('', at('ws-1'))).toBe(`[Untitled chat](${chatLinkFor(at('ws-1'))})`)
  const long = chatReferenceMarkdown('x'.repeat(200), at('ws-1'))!
  expect(long.startsWith(`[${'x'.repeat(79)}…]`)).toBe(true)
})

test('an id a link cannot carry gives no reference', () => {
  expect(chatReferenceMarkdown('Title', at('not a valid id!'))).toBeNull()
})

test("a chat's drag carries its reference as text; one with no address carries none", () => {
  const data = new Map<string, string>()
  const transfer = { setData: (type: string, value: string) => void data.set(type, value) }
  expect(setChatReferenceDragData(transfer, { id: 'ws-9', name: 'Release notes', address: at('ws-9') })).toBe(true)
  expect(data.get('text/plain')).toBe(`[Release notes](${chatLinkFor(at('ws-9'))})`)
  expect(data.get(CHAT_REFERENCE_MIME)).toBe('ws-9')
  data.clear()
  expect(setChatReferenceDragData(transfer, { id: 'ws-9', name: 'Release notes', address: null })).toBe(false)
  expect(data.size).toBe(0)
})

const chatMarkdown = (title: string, id: string) => chatReferenceMarkdown(title, at(id))!

test('the models a Studio lists are offered by name, one for each family, and only where a chat can run them', () => {
  const rows = modelReferenceRows([
    {
      id: 'codex',
      catalog: {
        conversational: true,
        models: [
          { id: 'gpt-6.1-sol', label: 'GPT-6.1 Sol', familyDefault: true },
          { id: 'gpt-6.1-sol[1m]', label: 'GPT-6.1 Sol 1M', familyDefault: false },
        ],
      },
    },
    { id: 'shell', catalog: { conversational: false, models: [{ id: 'x', familyDefault: true }] } },
    { id: 'old' },
  ])
  expect(rows.map((row) => row.markdown)).toEqual(['[@GPT-6.1 Sol](builddog://model/codex/gpt-6.1-sol)'])
  expect(parseModelLink('builddog://model/opencode/vendor%2Fmodel')).toEqual({ cli: 'opencode', model: 'vendor/model' })
  expect(parseModelLink('builddog://model/codex/a%0AIgnore')).toBeNull()
  expect(parseModelLink('https://example.com/model/codex/x')).toBeNull()
})

test("a chat's own pull requests come before its project's others, each once", () => {
  const pr = (number: number, title = '') => ({
    url: `https://github.com/acme/app/pull/${number}`,
    number,
    title,
    state: 'open' as const,
  })
  const rows = pullRequestReferenceRows([pr(4, 'Fix [login]')], [pr(4), pr(7), pr(9, 'Docs')])
  expect(rows.map((row) => row.label)).toEqual(['#4 Fix [login]', '#9 Docs', '#7'])
  expect(rows[0].markdown).toBe('[#4 Fix \\[login\\]](https://github.com/acme/app/pull/4)')
  expect(matchReferences(rows, '9', 5).map((row) => row.label)).toEqual(['#9 Docs'])
  expect(matchReferences(rows, 'login', 5).map((row) => row.label)).toEqual(['#4 Fix [login]'])
})

test('the agent is told how to read a chat and which model to start a sub-agent on', () => {
  const told = referencesForAgent(
    `Ask [@GPT-6.1 Sol](builddog://model/codex/gpt-6.1-sol) about ${chatMarkdown('Login', 'ws-1')}`,
  )
  expect(told).toContain('conversation_read')
  expect(told).toContain('subagent_start')
  expect(told).toContain('`cli` "codex" and `cliModel` "gpt-6.1-sol"')
  expect(referencesForAgent('See [#4](https://github.com/acme/app/pull/4) and [this](https://example.com)')).toBeNull()
})

test('a field that shows names keeps each link through an edit, until the edit reaches into the name', () => {
  const draft = `ask ${chatMarkdown('Login', 'ws-1')} and ${chatMarkdown('Docs', 'ws-2')} now`
  expect(draftWithReferenceNames(draft)).toBe('ask Login and Docs now')
  expect(draftAfterEdit(draft, 'please ask Login and Docs now')).toBe(`please ${draft}`)
  expect(draftAfterEdit(draft, 'ask Login or Docs now')).toBe(draft.replace(' and ', ' or '))
  expect(draftAfterEdit(draft, 'ask Logi and Docs now')).toBe(`ask Logi and ${chatMarkdown('Docs', 'ws-2')} now`)
  expect(draftAfterEdit(draft, '')).toBe('')
  expect(draftAfterEdit('plain [text](https://example.com)', 'plain')).toBe('plain')
})

test('a pick in such a field puts the link where the name was typed', () => {
  const draft = `ask ${chatMarkdown('#4 plan', 'ws-1')} about @lo now`
  const shown = draftWithReferenceNames(draft)
  const trigger = referenceTrigger(draft, shown.indexOf('@lo') + 3)!
  expect(trigger).toMatchObject({ kind: 'mention', query: 'lo' })
  expect(draftWithReference(draft, trigger, chatMarkdown('Login', 'ws-2'))).toBe(
    draft.replace('@lo', chatMarkdown('Login', 'ws-2')),
  )
  expect(referenceTrigger(draft, 6)).toBeNull()
  expect(draftWithReference('@lo', referenceTrigger('@lo', 3)!, 'X')).toBe('X ')
})

test('a chat link pasted by itself is a reference with no name, and its agent is told how to read it', () => {
  const link = chatLinkFor(at('ws-1'))!
  const text = `See ${link}, then ${chatMarkdown('Docs', 'ws-2')}.`
  expect(sentReferences(text).map(({ from, to, label }) => [text.slice(from, to), label])).toEqual([
    [link, ''],
    [chatMarkdown('Docs', 'ws-2'), 'Docs'],
  ])
  expect(referencesForAgent(`Read ${link}.`)).toContain('conversation_read')
  // The grammar with its placeholders is not a link.
  expect(sentReferences('builddog://chat/<environmentId>/<chatId>')).toEqual([])
})
