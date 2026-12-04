import assert from 'node:assert/strict'
import { test } from 'vitest'

import {
  classifyKnowledgeStep,
  knowledgeSearchQuestion,
  knowledgeSearchSources,
  pathInsideFolder,
  readKnowledgeStep,
  resolveStepPath,
  type KnowledgeStepTool,
} from '../src/knowledgeSteps'

const folder = '/Users/dev/notes'
const place = { cwd: '/Users/dev/project', home: '/Users/dev' }
const knowledge = { folder }

const read = (...names: string[]) => ({
  kind: 'read',
  files: names.map((name) => ({ path: `${folder}/${name}`, name })),
})

test('Claude Code: a Read of a file inside the knowledge folder is the knowledge base’s', () => {
  assert.deepEqual(
    classifyKnowledgeStep(
      { name: 'Read', input: { file_path: '/Users/dev/notes/product/naming.md' } },
      knowledge,
      place,
    ),
    read('product/naming.md'),
  )
  // A file beside the folder, whose name only starts the same, is not.
  assert.equal(
    classifyKnowledgeStep({ name: 'Read', input: { file_path: '/Users/dev/notes-old/a.md' } }, knowledge, place),
    null,
  )
  // Nor is a path that climbs back out of it.
  assert.equal(
    classifyKnowledgeStep({ name: 'Read', input: { file_path: '/Users/dev/notes/../secrets.md' } }, knowledge, place),
    null,
  )
  // An edit of a note is work on it, not a lookup.
  assert.equal(
    classifyKnowledgeStep({ name: 'Edit', input: { file_path: '/Users/dev/notes/a.md' } }, knowledge, place),
    null,
  )
})

test('Codex: a command that reads notes, wrapped in its shell and run in the folder it names', () => {
  const step = classifyKnowledgeStep(
    {
      name: 'Bash',
      kind: 'command',
      input: { command: `/bin/zsh -lc "sed -n '1,200p' product/naming.md"`, cwd: '/Users/dev/notes' },
    },
    knowledge,
    place,
  )
  assert.deepEqual(step, read('product/naming.md'))
  assert.deepEqual(
    classifyKnowledgeStep(
      { name: 'Bash', kind: 'command', input: { command: 'cat ~/notes/README.md ~/notes/release/update-feed.md' } },
      knowledge,
      place,
    ),
    read('README.md', 'release/update-feed.md'),
  )
  // A command that reads one note and one file of the project is ordinary work.
  assert.equal(
    classifyKnowledgeStep(
      { name: 'Bash', kind: 'command', input: { command: 'cat ~/notes/README.md package.json' } },
      knowledge,
      place,
    ),
    null,
  )
  // A command that reads a note and then does something else is a command:
  // its row opens to what it ran, which a knowledge row would hide.
  for (const command of [
    'cat ~/notes/a.md && rm -rf src',
    'cat ~/notes/a.md; git push',
    'cat ~/notes/a.md | sh',
    `/bin/zsh -lc "cat ~/notes/a.md && npm test"`,
    'cat ~/notes/a.md\nnpm test',
    'eval "cat ~/notes/a.md; touch src/changed"',
    `cat ~/notes/a.md | bash -c "cat ~/notes/b.md; rm -rf src"`,
    'cat ~/notes/a.md | xargs rm',
  ])
    assert.equal(
      classifyKnowledgeStep({ name: 'Bash', kind: 'command', input: { command } }, knowledge, place),
      null,
      command,
    )
  // Reads piped into reads are still reads, and so is an error stream sent away.
  assert.deepEqual(
    classifyKnowledgeStep(
      { name: 'Bash', kind: 'command', input: { command: `nl -ba ~/notes/a.md | sed -n '1,80p' 2>/dev/null` } },
      knowledge,
      place,
    ),
    read('a.md'),
  )
  // `eval` of a plain read is a read; PowerShell's Get-Content is one too.
  assert.deepEqual(
    classifyKnowledgeStep(
      { name: 'Bash', kind: 'command', input: { command: 'eval "cat ~/notes/a.md"' } },
      knowledge,
      place,
    ),
    read('a.md'),
  )
  assert.deepEqual(
    classifyKnowledgeStep(
      {
        name: 'shell',
        kind: 'command',
        input: { command: 'powershell -Command "Get-Content -TotalCount 40 C:/notes/a.md"' },
      },
      { folder: 'C:\\notes' },
      { cwd: 'C:\\project' },
    ),
    { kind: 'read', files: [{ path: 'C:/notes/a.md', name: 'a.md' }] },
  )
  // More notes than a row lists is not checked by halves: it is a command.
  const many = Array.from({ length: 51 }, (_, index) => `~/notes/${index}.md`).join(' ')
  assert.equal(
    classifyKnowledgeStep({ name: 'Bash', kind: 'command', input: { command: `cat ${many}` } }, knowledge, place),
    null,
  )
  // Writing into the knowledge base is not reading it.
  assert.equal(
    classifyKnowledgeStep(
      { name: 'Bash', kind: 'command', input: { command: 'cat a.md > ~/notes/a.md' } },
      knowledge,
      place,
    ),
    null,
  )
})

test('ACP agents: a read under the input key each agent uses, or its locations', () => {
  const shapes: KnowledgeStepTool[] = [
    { name: 'ReadFile', kind: 'file_read' as const, input: { absolute_path: '/Users/dev/notes/a.md' } },
    { name: 'read', kind: 'file_read' as const, input: { filePath: '/Users/dev/notes/a.md' } },
    { name: 'Read a.md', kind: 'file_read' as const, input: { locations: [{ path: '/Users/dev/notes/a.md' }] } },
    // Relative to the folder the agent runs in.
    { name: 'read', kind: 'file_read' as const, input: { path: '../notes/a.md' } },
  ]
  for (const tool of shapes) assert.deepEqual(classifyKnowledgeStep(tool, knowledge, place), read('a.md'), tool.name)
})

test('a Windows chat’s paths, in either separator and any case', () => {
  const step = classifyKnowledgeStep(
    { name: 'Read', input: { file_path: 'c:\\Users\\dev\\Notes\\product\\naming.md' } },
    { folder: 'C:\\Users\\dev\\notes' },
    { cwd: 'C:\\Users\\dev\\project' },
  )
  assert.deepEqual(step, {
    kind: 'read',
    files: [{ path: 'c:/Users/dev/Notes/product/naming.md', name: 'product/naming.md' }],
  })
  assert.equal(pathInsideFolder('C:\\notes', 'D:\\notes\\a.md'), null)
  // Elsewhere `Notes` and `notes` may be two folders.
  assert.equal(pathInsideFolder('/home/dev/notes', '/home/dev/Notes/a.md'), null)
  assert.equal(resolveStepPath('file:///C:/notes/a%20b.md', place), 'C:/notes/a b.md')
  assert.equal(resolveStepPath('~/a.md', { cwd: '/x' }), null)
})

test('a call to the knowledge base’s MCP server, under each runtime’s name for it', () => {
  const server = { server: { id: 'docs-search', name: 'Docs Search' } }
  const names = [
    { name: 'mcp__docs-search__search' },
    { name: 'mcp__docs_search__search' },
    { name: 'search', serverName: 'Docs Search' },
    { name: 'docs-search_search' },
    { name: 'search (docs-search MCP Server)' },
  ]
  for (const tool of names) assert.deepEqual(classifyKnowledgeStep(tool, server, place), { kind: 'search' }, tool.name)
  assert.equal(classifyKnowledgeStep({ name: 'mcp__other__search' }, server, place), null)
  // The server the provider named decides it, whatever the tool is called.
  assert.equal(classifyKnowledgeStep({ name: 'docs-search_lookup', serverName: 'other' }, server, place), null)
  // Codex writes a server's id as it is, dots and all.
  assert.deepEqual(
    classifyKnowledgeStep({ name: 'mcp__docs.search__find' }, { server: { id: 'docs.search', name: 'Docs' } }, place),
    { kind: 'search' },
  )
  assert.equal(
    classifyKnowledgeStep({ name: 'Read', input: { file_path: '/Users/dev/notes/a.md' } }, server, place),
    null,
  )
})

test('a mark read off the wire keeps only what is well formed', () => {
  assert.deepEqual(readKnowledgeStep(read('a.md')), read('a.md'))
  assert.deepEqual(readKnowledgeStep({ kind: 'search', extra: 1 }), { kind: 'search' })
  assert.equal(readKnowledgeStep({ kind: 'read', files: [{ path: '' }] }), undefined)
  assert.equal(readKnowledgeStep('read'), undefined)
})

test('what a search asked', () => {
  assert.equal(knowledgeSearchQuestion({ query: 'Where is the app ID used?', limit: 3 }), 'Where is the app ID used?')
  assert.equal(knowledgeSearchQuestion({ question: '  app\n id ' }), 'app id')
  assert.equal(knowledgeSearchQuestion({ topic: 'release' }), 'release')
  assert.equal(knowledgeSearchQuestion({ a: 'one', b: 'two' }), '')
})

test('the sources a search returned, in the shapes servers answer with', () => {
  const json = JSON.stringify({
    results: [
      { path: 'release/update-feed.md', score: 0.9 },
      { path: 'release/app-id.md' },
      { metadata: {}, document: { title: 'Naming' } },
    ],
  })
  assert.deepEqual(knowledgeSearchSources(json), ['release/update-feed.md', 'release/app-id.md', 'Naming'])
  // MCP content blocks: a text block holding JSON, and links to resources.
  assert.deepEqual(
    knowledgeSearchSources({
      content: [
        { type: 'text', text: JSON.stringify({ sources: ['product/naming.md'] }) },
        { type: 'resource_link', uri: 'file:///Users/dev/notes/release/app-id.md', name: 'app-id.md' },
      ],
    }),
    ['product/naming.md', '/Users/dev/notes/release/app-id.md'],
  )
  // An answer cut short of its end still names what it had.
  assert.deepEqual(knowledgeSearchSources('{"results":[{"path":"a.md"},{"path":"b.md"},{"pa'), ['a.md', 'b.md'])
  // Prose with its sources listed.
  assert.deepEqual(
    knowledgeSearchSources(
      'The app ID is in the feed.\n\nSources:\n- Source: release/update-feed.md\n[Naming](product/naming.md)',
    ),
    ['release/update-feed.md', 'product/naming.md'],
  )
  assert.deepEqual(knowledgeSearchSources('Nothing found.'), [])
  assert.deepEqual(knowledgeSearchSources(undefined), [])
})
