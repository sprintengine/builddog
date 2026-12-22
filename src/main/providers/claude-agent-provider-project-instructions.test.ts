import { mkdir, mkdtemp, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { expect, test } from 'vitest'

import type { ConversationEvent } from '../../shared/conversation-runtime'
import { copy } from '../../shared/copy'
import { CLAUDE_AGENT_PROVIDER_ID, createClaudeAgentProvider } from './claude-agent-provider'
import { PROJECT_INSTRUCTION_LIMITS, readProjectInstructions } from './claude-project-instructions'

// What a project tells Claude. The cases follow what Claude Code 2.1.354 lists
// under "Memory files" (`/context all`) for a project laid out the same way.

async function project(files: Record<string, string>): Promise<string> {
  const root = join(await mkdtemp(join(tmpdir(), 'instructions-')), 'app')
  await mkdir(root)
  for (const [name, text] of Object.entries(files)) {
    await mkdir(dirname(join(root, name)), { recursive: true })
    await writeFile(join(root, name), text)
  }
  return root
}

const namesIn = (root: string, text: string) =>
  [...text.matchAll(/^Contents of (.+) \(project instructions\):$/gm)].map((match) => match[1]!.slice(root.length + 1))

const read = async (root: string) => {
  const found = await readProjectInstructions(root)
  return { ...found, names: namesIn(root, found.text) }
}

test('an import brings the file it names, after the file that imports it', async () => {
  const root = await project({ 'CLAUDE.md': '@AGENTS.md\n', 'AGENTS.md': 'The codeword is MARZIPAN.' })
  const found = await read(root)
  expect(found.names).toEqual(['CLAUDE.md', 'AGENTS.md'])
  expect(found.text).toContain('The codeword is MARZIPAN.')
})

test('an import in code or in a comment is only words', async () => {
  const names = ['span', 'fence', 'tilde', 'indented', 'comment', 'block', 'pre', 'mail', 'quoted']
  const root = await project({
    ...Object.fromEntries(names.map((name) => [`docs/${name}.md`, name])),
    'docs/yes.md': 'yes',
    'docs/after.md': 'after',
    'CLAUDE.md': [
      'Read `@docs/span.md` and dev@docs/mail.md and "@docs/quoted.md" <!-- @docs/comment.md --> and **@docs/yes.md**.',
      '```',
      '@docs/fence.md',
      '```',
      '- item',
      '  ~~~',
      '  @docs/tilde.md',
      '  ~~~',
      '',
      'text',
      '',
      '    @docs/indented.md',
      '',
      '<!--',
      '@docs/block.md',
      '--> @docs/after.md',
      '',
      '<pre>',
      '@docs/pre.md',
      '</pre>',
    ].join('\n'),
  })
  expect((await read(root)).names).toEqual(['CLAUDE.md', 'docs/yes.md', 'docs/after.md'])
})

test('imports go four files deep, resolve from their own folder, and do not loop', async () => {
  const root = await project({
    'CLAUDE.md': 'See @docs/d1.md, and @docs/with\\ space.md#part.',
    'docs/d1.md': '@d2.md @../CLAUDE.md @d1.md',
    'docs/d2.md': '@d3.md',
    'docs/d3.md': '@d4.md',
    'docs/d4.md': '@d5.md',
    'docs/d5.md': 'too deep',
    'docs/with space.md': 'spaced',
  })
  expect((await read(root)).names).toEqual([
    'CLAUDE.md',
    'docs/d1.md',
    'docs/d2.md',
    'docs/d3.md',
    'docs/d4.md',
    'docs/with space.md',
  ])
})

test('nothing outside the project is read, by a path or through a link', async () => {
  const root = await project({ 'docs/inside.md': 'inside', 'CLAUDE.local.md': 'mine' })
  const outside = dirname(root)
  await writeFile(join(outside, 'id_key'), 'SECRET')
  await mkdir(join(outside, 'rules'))
  await writeFile(join(outside, 'rules', 'far.md'), 'SECRET')
  await symlink(join(outside, 'id_key'), join(root, 'docs', 'linked.md'))
  await symlink(outside, join(root, 'up'))
  await mkdir(join(root, '.claude'))
  await symlink(join(outside, 'rules'), join(root, '.claude', 'rules'))
  await symlink(join(outside, 'id_key'), join(root, '.claude', 'CLAUDE.md'))
  await writeFile(
    join(root, 'CLAUDE.md'),
    `@../id_key @${outside}/id_key @docs/linked.md @up/id_key @~/../../../../../..${outside}/id_key @docs/inside.md`,
  )
  const found = await read(root)
  expect(found.names).toEqual(['CLAUDE.md', 'docs/inside.md', 'CLAUDE.local.md'])
  expect(found.text).not.toContain('SECRET')
})

test('a CLAUDE.md that links to a file of the project is read', async () => {
  const root = await project({ 'docs/AGENTS.md': 'Rules. @more.md', 'docs/more.md': 'More.' })
  await symlink(join('docs', 'AGENTS.md'), join(root, 'CLAUDE.md'))
  expect((await read(root)).names).toEqual(['docs/AGENTS.md', 'docs/more.md'])
})

test('rules load unless they are for some paths only, and the private file comes last', async () => {
  const rule = (paths: string) => `---\n${paths}\n---\nrule\n`
  const root = await project({
    'CLAUDE.local.md': 'mine',
    '.claude/CLAUDE.md': 'shared',
    '.claude/rules/a-plain.md': 'plain',
    '.claude/rules/b-list.md': rule('paths:\n  - "src/**/*.ts"'),
    '.claude/rules/c-comma.md': rule('paths: src/**, docs/**'),
    '.claude/rules/d-files.md': rule('paths: "**/*"'),
    '.claude/rules/e-mixed.md': rule('paths:\n  - "**"\n  - "src/**"'),
    '.claude/rules/f-all.md': rule('paths:\n  - "**"'),
    '.claude/rules/g-empty.md': rule('paths: []'),
    '.claude/rules/h-other.md': rule('description: hi'),
    '.claude/rules/i/nested.md': 'nested',
    '.claude/rules/note.txt': 'no',
  })
  const found = await read(root)
  expect(found.names).toEqual([
    '.claude/CLAUDE.md',
    '.claude/rules/a-plain.md',
    '.claude/rules/f-all.md',
    '.claude/rules/g-empty.md',
    '.claude/rules/h-other.md',
    '.claude/rules/i/nested.md',
    'CLAUDE.local.md',
  ])
  expect(found.text).not.toContain('description: hi')
})

test('a file past a size limit is left out and named', async () => {
  const large = 'x'.repeat(PROJECT_INSTRUCTION_LIMITS.fileBytes + 1)
  const root = await project({ 'CLAUDE.md': '@big.md @a.md @b.md @c.md', 'big.md': large })
  for (const name of ['a', 'b', 'c']) await writeFile(join(root, `${name}.md`), 'y'.repeat(64 * 1024))
  const found = await read(root)
  expect(found.names).toEqual(['CLAUDE.md', 'a.md', 'b.md'])
  expect(found.tooLarge).toEqual(['big.md', 'c.md'])
})

test('a chat gives Claude the imported file, and says once that one was too large', async () => {
  const root = await project({
    'CLAUDE.md': '@AGENTS.md @big.md',
    'AGENTS.md': 'The codeword is MARZIPAN.',
    'big.md': 'x'.repeat(PROJECT_INSTRUCTION_LIMITS.fileBytes + 1),
  })
  const options: Record<string, unknown>[] = []
  const adapter = createClaudeAgentProvider({
    loadQuery: (async () => (params: { prompt: AsyncIterable<unknown>; options: Record<string, unknown> }) => {
      options.push(params.options)
      return {
        async *[Symbol.asyncIterator]() {
          for await (const _ of params.prompt) {
            yield { type: 'system', subtype: 'init', session_id: 'native' }
            yield { type: 'result', subtype: 'success', is_error: false, session_id: 'native' }
          }
        },
      }
    }) as never,
    resolveExecutable: async () => '/fake/bin/claude',
    buildEnv: () => ({ PATH: '/usr/bin' }),
  })
  const run = async (turnId: string) => {
    const input = {
      sessionId: 's',
      workspaceId: 'w',
      agentId: 'a',
      providerId: CLAUDE_AGENT_PROVIDER_ID,
      modelId: 'sonnet',
      workspaceRoot: root,
      turnId,
      requestId: `approval_${turnId}`,
      message: 'hi',
    }
    if (turnId === 't1') await adapter.startSession(input)
    const events: ConversationEvent[] = []
    for await (const event of (await adapter.sendTurn(input)) as AsyncIterable<ConversationEvent>) events.push(event)
    return events.filter((event) => event.type === 'command_output').map((event) => event.payload?.output)
  }
  const first = await run('t1')
  adapter.disposeChildProcess('s')
  const second = await run('t2')
  await adapter.disposeAll()
  expect(options).toHaveLength(2)
  expect((options[0]!.systemPrompt as { append: string }).append).toContain('The codeword is MARZIPAN.')
  expect(options[0]!.settingSources).toEqual(['user'])
  expect(first).toEqual([copy.main.providers.claudeAgentProvider.projectInstructionsTooLarge(['big.md'])])
  expect(second).toEqual([])
})
