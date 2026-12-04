import { afterEach, expect, test } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import { JSDOM } from 'jsdom'
import { KnowledgeReadsRow, KnowledgeSearchRow } from './KnowledgeRows'
import { WorkTimeline } from '../timelineRows'
import { ConversationLinkProvider } from '../conversationLinks'
import { setConversationDisclosures } from '../conversationViewState'
import type { TranscriptToolEntry } from '../conversationProjection'

// A chat that read three notes shows one knowledge row listing those three,
// and a search of the knowledge base's server shows its question and sources.

const VIEW = 'env:knowledge-chat'

function tool(values: Partial<TranscriptToolEntry>): TranscriptToolEntry {
  return { kind: 'tool', id: 'tool', turnId: 'turn', name: 'Read', status: 'done', ...values }
}

const note = (name: string) => ({ path: `/Users/dev/notes/${name}`, name })
const read = (id: string, name: string) =>
  tool({ id, input: { file_path: `/Users/dev/notes/${name}` }, knowledge: { kind: 'read', files: [note(name)] } })
const reads = [read('r1', 'README.md'), read('r2', 'product/naming.md'), read('r3', 'release/update-feed.md')]
const search = tool({
  id: 's1',
  name: 'mcp__docs__search',
  toolKind: 'mcp',
  input: { query: 'Where is the app ID used?' },
  output: JSON.stringify({ results: [{ path: 'release/update-feed.md' }, { path: 'release/app-id.md' }] }),
  knowledge: { kind: 'search' },
})

function draw(node: React.ReactNode): Document {
  const html = renderToStaticMarkup(
    <ConversationLinkProvider viewKey={VIEW} workspaceId="chat" agentId="agent" workspaceRoot="/r" cwd="/r">
      {node}
    </ConversationLinkProvider>,
  )
  return new JSDOM(html).window.document
}

afterEach(() => {
  setConversationDisclosures(VIEW, ['knowledge:r1', 'tool:s1'], false)
})

test('three notes read in a row are one row, with the knowledge glyph in its purple', () => {
  const doc = draw(<KnowledgeReadsRow tools={reads} />)
  const button = doc.querySelector('button[aria-expanded]')
  expect(button?.textContent).toContain('Read 3 files from the knowledge base')
  expect(button?.getAttribute('aria-expanded')).toBe('false')
  expect(button?.innerHTML).toContain('--sem-color-pill-knowledge')
  // Closed, the files are not listed.
  expect(doc.querySelector('ul')).toBeNull()
})

test('opened, the row lists the files where they are in the knowledge base', () => {
  setConversationDisclosures(VIEW, ['knowledge:r1'], true)
  const doc = draw(<KnowledgeReadsRow tools={reads} />)
  expect(Array.from(doc.querySelectorAll('li'), (item) => item.textContent)).toEqual([
    'README.md',
    'product/naming.md',
    'release/update-feed.md',
  ])
})

test('a read still running says so in the row', () => {
  const doc = draw(<KnowledgeReadsRow tools={[{ ...reads[0]!, status: 'running' }, reads[1]!]} />)
  expect(doc.body.textContent).toContain('Reading 2 files from the knowledge base')
})

test('a search says its question and how many sources came back, and opens to them', () => {
  const closed = draw(<KnowledgeSearchRow tool={search} />)
  expect(closed.body.textContent).toContain('Searched the knowledge base for “Where is the app ID used?”')
  expect(closed.body.textContent).toContain('· 2 sources')
  expect(closed.body.innerHTML).toContain('--sem-color-pill-knowledge')
  setConversationDisclosures(VIEW, ['tool:s1'], true)
  const open = draw(<KnowledgeSearchRow tool={search} />)
  expect(Array.from(open.querySelectorAll('li'), (item) => item.textContent)).toEqual([
    'release/update-feed.md',
    'release/app-id.md',
  ])
})

test('a turn draws its knowledge reads as one row between the folds of its other steps', () => {
  const grep = tool({ id: 'g1', name: 'Grep', toolKind: 'search', input: { pattern: 'Studio' } })
  const edit = tool({ id: 'e1', name: 'Edit', toolKind: 'file_edit', input: { file_path: 'a.ts' } })
  const edit2 = tool({ id: 'e2', name: 'Edit', toolKind: 'file_edit', input: { file_path: 'b.ts' } })
  const doc = draw(<WorkTimeline tools={[grep, ...reads, search, edit, edit2]} live={false} turnId="turn" inTurn />)
  const rows = Array.from(doc.querySelectorAll('button[aria-expanded], [data-tool-label]'), (row) =>
    (row.textContent ?? '').trim(),
  )
  expect(rows[0]).toContain('Searched for “Studio”')
  expect(rows[1]).toContain('Read 3 files from the knowledge base')
  expect(rows[2]).toContain('Searched the knowledge base')
  expect(rows[3]).toContain('Edited 2 files')
  expect(rows).toHaveLength(4)
})

test('a read that failed is not one of the knowledge base’s: it is a step that says what went wrong', () => {
  const failed = { ...reads[2]!, outputStatus: 'error' as const, output: 'File does not exist.' }
  const doc = draw(<WorkTimeline tools={[reads[0]!, reads[1]!, failed]} live={false} turnId="turn" inTurn />)
  const rows = Array.from(doc.querySelectorAll('button[aria-expanded], [data-tool-label]'), (row) =>
    (row.textContent ?? '').trim(),
  )
  expect(rows[0]).toContain('Read 2 files from the knowledge base')
  expect(rows[1]).toContain('Read update-feed.md')
  expect(doc.querySelector('[data-tone="error"]')).not.toBeNull()
})

test('a search whose answer came cut short does not count its sources', () => {
  const doc = draw(<KnowledgeSearchRow tool={{ ...search, truncated: true }} />)
  expect(doc.body.textContent).not.toContain('sources')
})
