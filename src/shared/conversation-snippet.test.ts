import { expect, test } from 'vitest'
import {
  bestConversationHit,
  matchSegments,
  shapeSnippet,
  snippetSpeaker,
  SNIPPET_LEAD_CHARS,
} from './conversation-snippet'

test('a snippet starts near its match, on a word, and says where it was cut', () => {
  const before = 'So we have a bunch of pull requests open and I think we should look at them first before'
  const shaped = shapeSnippet(`…${before} the wave model\n\nchanges land.…`, 'WAVE')!
  expect(shaped.startsWith('…')).toBe(true)
  expect(shaped.endsWith('…')).toBe(true)
  // The match sits within the lead, so it is on screen in a truncated line.
  expect(shaped.toLowerCase().indexOf('wave')).toBeLessThanOrEqual(SNIPPET_LEAD_CHARS + 2)
  // Whole words, one space between them.
  expect(shaped).toBe('…should look at them first before the wave model changes land.…')
})

test('a short message is shown whole, and a message without the query is no snippet at all', () => {
  expect(shapeSnippet('Is the wave model wired up?', 'wave')).toBe('Is the wave model wired up?')
  expect(shapeSnippet('You can use Opus subagents for this work.', 'wave')).toBeNull()
  expect(shapeSnippet('anything', '  ')).toBeNull()
})

test('every occurrence of the query is marked, whatever its case', () => {
  expect(matchSegments('Wave after wave', 'wave')).toEqual([
    { text: 'Wave', match: true },
    { text: ' after ', match: false },
    { text: 'wave', match: true },
  ])
  expect(matchSegments('no match here', 'wave')).toEqual([{ text: 'no match here', match: false }])
  expect(matchSegments('text', '')).toEqual([{ text: 'text', match: false }])
})

test('each word is marked where the phrase is not there whole, and the line starts at the first', () => {
  expect(matchSegments('Fix the login page', 'login fix').filter((part) => part.match)).toEqual([
    { text: 'Fix', match: true },
    { text: 'login', match: true },
  ])
  const shaped = shapeSnippet(`${'padding '.repeat(20)}the Café by the parser`, 'parser cafe')!
  expect(shaped.indexOf('Café')).toBeLessThanOrEqual(SNIPPET_LEAD_CHARS + 2)
  expect(shapeSnippet('the login page', 'login fix')).toBeNull()
})

test('the message a chat shows is the person’s own, then the newest', () => {
  const said = (seq: number, from?: 'person' | 'agent' | 'studio', snippet = 'wave model') => ({
    seq,
    snippet,
    ...(from ? { from } : {}),
  })
  const hits = [said(3, 'agent'), said(9, 'person'), said(2, 'person'), said(40, 'studio')]
  expect(bestConversationHit(hits, 'wave')?.seq).toBe(9)
  expect(bestConversationHit([said(3, 'agent'), said(7, 'agent')], 'wave')?.seq).toBe(7)
  // The words side by side, as typed, beat the same words apart, whoever wrote them.
  expect(bestConversationHit([said(3, 'agent'), said(9, 'person', 'model a wave')], 'wave model')?.seq).toBe(3)
  // A host that predates `from` still gets a row.
  expect(bestConversationHit([said(1)], 'wave')?.seq).toBe(1)
  expect(bestConversationHit([], 'wave')).toBeNull()
  expect([snippetSpeaker('person'), snippetSpeaker('agent'), snippetSpeaker(undefined)]).toEqual(['You', 'Agent', null])
})
