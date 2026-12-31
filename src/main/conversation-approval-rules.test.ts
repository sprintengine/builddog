import { test, expect } from 'vitest'
import { mkdtemp, mkdir, realpath, symlink, writeFile } from 'fs/promises'
import { tmpdir } from 'os'
import { join } from 'path'
import { openTestDatabase, removeTestFolder } from '../../tests/studio-database'
import type { StudioDatabase } from '../server/db/database'
import { ConversationApprovalRuleStore } from './conversation-approval-rules'

/** The rules as the database keeps them, in order. */
const saved = async (db: StudioDatabase) =>
  (await db.all<{ body: string }>('SELECT body FROM approval_rules ORDER BY rowid')).map(
    (row) => JSON.parse(row.body) as { id: string; matcher: { tool?: string } },
  )

test('conversation grants expire; workspace grants persist and revoke without leaking across roots', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'conversation-grants-'))
  try {
    const app = join(dir, 'app')
    const other = join(dir, 'other')
    await Promise.all([mkdir(app), mkdir(other)])
    const db = openTestDatabase(dir)
    const store = new ConversationApprovalRuleStore(db)
    const request = { action: 'Bash', input: { command: 'rg value src' } }
    await store.remember(app, 'session', request, 'conversation')
    expect(await store.match(app, 'session', request)).not.toBeNull()
    expect(await store.match(app, 'other', request)).toBeNull()
    store.dropSession('session')
    expect(await store.match(app, 'session', request)).toBeNull()
    const rule = await store.remember(app, 'session', request, 'always')
    const reloaded = new ConversationApprovalRuleStore(db)
    expect(await reloaded.match(app, 'other', request)).not.toBeNull()
    expect(await reloaded.match(other, 'other', request)).toBeNull()
    await reloaded.revoke(rule.id)
    expect(await new ConversationApprovalRuleStore(db).list()).toEqual([])
  } finally {
    await removeTestFolder(dir)
  }
})

test('symlink escapes and dangerous commands cannot create or use remembered grants', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'conversation-grant-scope-'))
  try {
    const root = join(dir, 'workspace')
    await mkdir(root)
    await mkdir(join(dir, 'outside'))
    const store = new ConversationApprovalRuleStore()
    const safe = { action: 'Write', input: { path: 'new/file.ts' } }
    await store.remember(root, 'session', safe, 'conversation')
    expect(await store.match(root, 'session', safe)).not.toBeNull()
    await symlink(join(dir, 'outside'), join(root, 'link'))
    const unsafe = { action: 'Write', input: { path: 'link/secret.ts' } }
    expect(await store.match(root, 'session', unsafe)).toBeNull()
    await expect(store.remember(root, 'session', unsafe, 'conversation')).rejects.toThrow('only be allowed once')
    await expect(
      store.remember(root, 'session', { action: 'Bash', input: { command: 'sudo ls' } }, 'conversation'),
    ).rejects.toThrow('only be allowed once')
  } finally {
    await removeTestFolder(dir)
  }
})

test('a grant for a command that reads files does not follow a link out of the workspace', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'conversation-grant-command-'))
  try {
    const root = join(dir, 'workspace')
    await mkdir(join(root, 'src'), { recursive: true })
    await mkdir(join(root, '.git'))
    await mkdir(join(dir, 'outside', 'deep'), { recursive: true })
    await writeFile(join(dir, 'outside', 'secret.txt'), 'secret')
    await writeFile(join(root, 'src', 'a.txt'), 'a')
    await symlink(join(dir, 'outside', 'secret.txt'), join(root, 'notes.txt'))
    await symlink(join(dir, 'outside', 'deep'), join(root, 'docs'))
    await symlink(join(dir, 'outside', 'gone.txt'), join(root, 'dangling.txt'))
    await symlink(join(root, 'loop'), join(root, 'loop'))
    await symlink(join(root, '.git'), join(root, 'repository'))
    await symlink(join(root, 'src'), join(root, 'source'))
    const store = new ConversationApprovalRuleStore()
    const run = (command: string) => ({ action: 'Bash', input: { command } })
    for (const command of ['cat src/a.txt', 'grep value src/a.txt', 'echo hello'])
      await store.remember(root, 'session', run(command), 'conversation')

    for (const command of [
      'cat notes.txt',
      'cat src/a.txt notes.txt',
      `cat ${join(root, 'notes.txt')}`,
      'cat docs/new.txt',
      // The shell follows the link first, so this is the outside folder's own file.
      'cat docs/../secret.txt',
      'cat dangling.txt',
      'cat loop',
      'cat repository/config',
      'grep --file=notes.txt value src',
      'grep -fnotes.txt src/a.txt',
      'grep -nfnotes.txt src/a.txt',
    ])
      expect(await store.match(root, 'session', run(command)), command).toBeNull()
    await expect(store.remember(root, 'session', run('head notes.txt'), 'conversation')).rejects.toThrow(
      'only be allowed once',
    )

    for (const command of [
      'cat src/a.txt',
      'cat source/a.txt',
      'cat src/missing.txt',
      'cat source/../src/a.txt',
      'grep -n value src',
      // Words that are printed name no file.
      'echo notes.txt',
    ])
      expect(await store.match(root, 'session', run(command)), command).not.toBeNull()
  } finally {
    await removeTestFolder(dir)
  }
})

test('a grant sees a link whose name looks like an option', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'conversation-grant-dash-'))
  try {
    const root = join(dir, 'workspace')
    await mkdir(join(root, '-folder'), { recursive: true })
    await writeFile(join(dir, 'secret.txt'), 'secret')
    await writeFile(join(dir, 'b=c'), 'secret')
    await writeFile(join(root, '-inside'), 'a')
    await writeFile(join(root, 'a.txt'), 'a')
    for (const name of ['-x', '--long', '--name=value']) await symlink(join(dir, 'secret.txt'), join(root, name))
    const store = new ConversationApprovalRuleStore()
    const run = (command: string) => ({ action: 'Bash', input: { command } })
    for (const command of ['cat a.txt', 'grep value a.txt'])
      await store.remember(root, 'session', run(command), 'conversation')

    for (const command of [
      'cat -- -x',
      'cat -- a.txt -x',
      'cat ./-x',
      'cat -- ./-x',
      'cat -- --long',
      'cat -- --name=value',
      'cat -- -folder/../../b=c',
      // The value of an option, which needs no `--` before it.
      'grep -f -x a.txt',
    ])
      expect(await store.match(root, 'session', run(command)), command).toBeNull()

    for (const command of ['cat -- -inside', 'cat ./-inside', 'cat -n a.txt', 'cat -- a.txt'])
      expect(await store.match(root, 'session', run(command)), command).not.toBeNull()
  } finally {
    await removeTestFolder(dir)
  }
})

test('a workspace that is itself reached through a link keeps its grants', async () => {
  // On macOS the folder for temporary files is behind a link of its own, so
  // both spellings of it are tried too.
  const dir = await mkdtemp(join(tmpdir(), 'conversation-grant-linked-root-'))
  try {
    await mkdir(join(dir, 'real', 'src'), { recursive: true })
    await writeFile(join(dir, 'real', 'src', 'a.txt'), 'a')
    await symlink(join(dir, 'real'), join(dir, 'linked'))
    for (const root of [join(dir, 'linked'), join(dir, 'real'), join(await realpath(dir), 'real')]) {
      const store = new ConversationApprovalRuleStore()
      for (const request of [
        { action: 'Bash', input: { command: 'cat src/a.txt' } },
        { action: 'Bash', input: { command: `cat ${join(root, 'src', 'a.txt')}` } },
        { action: 'Write', input: { path: join(root, 'src', 'new', 'b.txt') } },
      ]) {
        await store.remember(root, 'session', request, 'conversation')
        expect(await store.match(root, 'session', request), root).not.toBeNull()
      }
    }
  } finally {
    await removeTestFolder(dir)
  }
})

test('a stored rule this build does not read grants nothing', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'conversation-grant-unread-'))
  try {
    // A program-wide grant, a shape this build never writes.
    const unread = {
      id: 'rg',
      workspaceRoot: '/workspace/app',
      toolKind: 'command',
      toolName: 'Bash',
      matcher: { type: 'program', program: 'rg' },
      label: 'Bash: rg',
      createdAt: 1,
    }
    const db = openTestDatabase(dir)
    await db.batch([
      {
        sql: 'INSERT INTO approval_rules (id, workspace_root, body) VALUES (?, ?, ?)',
        params: [unread.id, unread.workspaceRoot, JSON.stringify(unread)],
      },
    ])
    const store = new ConversationApprovalRuleStore(db)
    expect(await store.match('/workspace/app', 'session', { action: 'Bash', input: { command: 'rg x' } })).toBeNull()
    expect(await store.list()).toEqual([])
  } finally {
    await removeTestFolder(dir)
  }
})

test('a file grant does not follow a symlink into the git directory', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'conversation-grant-git-'))
  try {
    const root = join(dir, 'workspace')
    await mkdir(join(root, '.git', 'hooks'), { recursive: true })
    const store = new ConversationApprovalRuleStore()
    await store.remember(root, 'session', { action: 'Write', input: { path: 'src/a.ts' } }, 'conversation')
    await symlink(join(root, '.git', 'hooks'), join(root, 'tools'))
    expect(await store.match(root, 'session', { action: 'Write', input: { path: 'tools/pre-commit' } })).toBeNull()
    expect(await store.match(root, 'session', { action: 'Write', input: { path: '.git/hooks/pre-commit' } })).toBeNull()
    expect(await store.match(root, 'session', { action: 'Write', input: { path: 'src/b.ts' } })).not.toBeNull()
  } finally {
    await removeTestFolder(dir)
  }
})

test('a revoked app’s tools lose every approval, in either spelling, saved or for a session', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'conversation-grant-apps-'))
  try {
    const db = openTestDatabase(dir)
    const store = new ConversationApprovalRuleStore(db)
    const call = (tool: string) => ({
      action: `mcp__builddog__${tool}`,
      input: {},
      toolKind: 'mcp' as const,
    })
    await store.remember('/workspace/app', 'session', call('game_spawn_enemy'), 'always')
    await store.remember('/workspace/app', 'session', call('game.screenshot'), 'conversation')
    await store.remember('/workspace/app', 'session', call('gamepad_press'), 'always')
    await store.remember('/workspace/app', 'session', call('browser_open'), 'always')
    expect(await store.forgetGatewayToolsets(['game'])).toBe(1)
    expect(await store.match('/workspace/app', 'session', call('game_spawn_enemy'))).toBeNull()
    expect(await store.match('/workspace/app', 'session', call('game.screenshot'))).toBeNull()
    // Another toolset whose name only starts the same, and Studio's own tools, keep theirs.
    expect(await store.match('/workspace/app', 'session', call('gamepad_press'))).not.toBeNull()
    expect(await store.match('/workspace/app', 'session', call('browser_open'))).not.toBeNull()
    expect((await saved(db)).map((rule) => rule.matcher.tool).sort()).toEqual(['browser_open', 'gamepad_press'])
  } finally {
    await removeTestFolder(dir)
  }
})
