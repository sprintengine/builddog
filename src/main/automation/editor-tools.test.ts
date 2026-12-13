import assert from 'node:assert/strict'
import { link, mkdir, mkdtemp, realpath, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, test } from 'vitest'

import { changelistOwnerId } from '../../shared/git/changelists'
import type { McpConnectionContext, McpToolRegistration } from '../../shared/modules/mcp-tools'
import { nodePathPolicyFs } from '../editor-reveal/editor-tool-backends'
import {
  createEditorShowTools,
  createEditorStateTool,
  EDITOR_MUTATION_TOOL_NAMES,
  type EditorShowing,
  type EditorShowToolsDeps,
  type EditorStateToolDeps,
} from './editor-tools'
import { isStudioGatewayMutation } from './studio-gateway-tools'
import { requiredScopeForTool } from './tailnet/tailnet-scopes'

let root = ''
let repo = ''
let outside = ''

beforeAll(async () => {
  root = await realpath(await mkdtemp(join(tmpdir(), 'editor-tools-')))
  repo = join(root, 'repo')
  outside = join(root, 'tmp')
  await mkdir(join(repo, 'src'), { recursive: true })
  await mkdir(outside, { recursive: true })
  for (const name of ['a.ts', 'b.ts', 'c.ts']) await writeFile(join(repo, 'src', name), 'x\n'.repeat(20))
  await writeFile(join(outside, 'fix.patch'), '+y\n')
  await writeFile(join(outside, 'other.txt'), 'z\n')
})

afterAll(async () => {
  if (root) await rm(root, { recursive: true, force: true })
})

const agent: McpConnectionContext = {
  metadata: { kind: 'studio-agent', workspaceId: 'ws-1', agentId: 'agent-7', agentName: 'Claude' },
}

function build(overrides: Partial<EditorShowToolsDeps & EditorStateToolDeps> = {}) {
  const reveals: EditorShowing[] = []
  const deps: EditorShowToolsDeps & EditorStateToolDeps = {
    findWorkspace: (id) => (id === 'ws-1' ? { folderPath: repo } : null),
    findAgentSession: () => ({
      cwd: repo,
      worktreePath: null,
      gitRoot: repo,
      hostId: null,
      pathStyle: null,
    }),
    resolveRepoRoot: async (dir) => (dir.startsWith(repo) ? repo : null),
    listWorktreePaths: async () => [repo],
    fs: nodePathPolicyFs,
    homeDir: () => join(root, 'home'),
    userDataDir: () => join(root, 'user-data'),
    record: (showing) => {
      reveals.push(showing)
    },
    queryState: async () => ({
      windowVisible: true,
      active: {
        path: join(repo, 'src', 'a.ts'),
        view: 'file',
        visibleRange: { startLine: 1, endLine: 20 },
        selection: null,
      },
      openFiles: [join(repo, 'src', 'a.ts')],
    }),
    hasPendingReveal: () => false,
    isAppFocused: () => false,
    diff: {
      workingTree: async () =>
        Array.from({ length: 40 }, (_, index) => ({
          relativePath: index < 3 ? `src/${'abc'[index]}.ts` : `other/file-${index}.ts`,
          staged: false,
          unstaged: true,
        })),
      branch: async () => ['src/a.ts', 'src/b.ts'],
      commit: async () => ['src/a.ts'],
      resolveCommit: async (_repo, revision) =>
        revision === 'abc1234' ? 'a'.repeat(40) : revision === 'offbranch' ? 'b'.repeat(40) : null,
      branchCommits: async () => ['a'.repeat(40)],
      // Only the calling agent of the calling chat has a list: an `agent-7` in
      // another workspace is a different agent.
      agentChangelistPaths: async (_repo, owner) =>
        owner.workspaceId === 'ws-1' && owner.agentId === 'agent-7' ? ['src/a.ts', 'src/b.ts', 'src/c.ts'] : null,
    },
    ...overrides,
  }
  const tools = [...createEditorShowTools(deps), ...createEditorStateTool(deps)]
  const tool = (name: string): McpToolRegistration => {
    const found = tools.find((candidate) => candidate.name === name)
    assert.ok(found, name)
    return found
  }
  return { tool, reveals }
}

function structured(result: { structuredContent?: Record<string, unknown> }): Record<string, unknown> {
  return result.structuredContent ?? {}
}

test('open and open_diff are audited mutations needing workspace:operate; state is a read', () => {
  assert.deepEqual([...EDITOR_MUTATION_TOOL_NAMES].sort(), ['editor.open', 'editor.open_diff'])
  for (const name of EDITOR_MUTATION_TOOL_NAMES) {
    assert.equal(isStudioGatewayMutation(name), true, name)
    assert.equal(requiredScopeForTool(name, isStudioGatewayMutation(name)), 'workspace:operate')
  }
  assert.equal(isStudioGatewayMutation('editor.state'), false)
  assert.equal(requiredScopeForTool('editor.state', false), 'workspace:read')
})

test('editor.open opens files inside and outside the workspace and refuses the rest', async () => {
  const { tool, reveals } = build()
  const result = await tool('editor.open').handler(
    {
      files: [
        { path: 'src/a.ts', range: { startLine: 4, endLine: 90 } },
        { path: join(outside, 'fix.patch') },
        { path: join(outside, 'other.txt') },
        { path: 'src/missing.ts' },
      ],
    },
    agent,
  )
  assert.equal(result.isError, undefined)
  const body = structured(result)
  const files = body.files as Array<Record<string, unknown>>
  assert.deepEqual(
    files.map((file) => [file.displayPath, file.status, file.reason]),
    [
      ['src/a.ts', 'opened', null],
      [join(outside, 'fix.patch'), 'opened', null],
      [join(outside, 'other.txt'), 'opened', null],
      ['src/missing.ts', 'refused', 'not_found'],
    ],
  )
  assert.equal(files[0].lineCount, 20)
  assert.equal(reveals.length, 1)
  const sent = reveals[0]
  assert.deepEqual(
    sent.files.map((file) => file.path),
    [join(repo, 'src', 'a.ts'), join(outside, 'fix.patch'), join(outside, 'other.txt')],
  )
  // Clamped to the file: the editor cannot show line 90 of 20.
  assert.deepEqual(sent.files[0].range, { startLine: 4, endLine: 20 })
})

test('editor.open writes what the chat shows and returns at once, with the instruction not to retry', async () => {
  const { tool, reveals } = build()
  const body = structured(await tool('editor.open').handler({ files: [{ path: 'src/a.ts' }] }, agent))
  assert.equal(body.shown, undefined)
  assert.match(String(body.note), /do not retry/)
  assert.equal(reveals[0]?.workspaceId, 'ws-1')
})

test("a file's diff in a repository other than the agent's own checkout is marked as elsewhere", async () => {
  const sub = join(repo, 'src')
  const own = build()
  await own.tool('editor.open').handler({ files: [{ path: 'src/a.ts', view: 'diff' }] }, agent)
  assert.ok(own.reveals[0]?.diff)
  assert.equal(own.reveals[0].diff.elsewhere, undefined)
  // `src` stands for a submodule: the file's repository is not the checkout's.
  const other = build({
    resolveRepoRoot: async (dir) => (dir.startsWith(sub) ? sub : dir.startsWith(repo) ? repo : null),
    diff: {
      workingTree: async () => [{ relativePath: 'a.ts', staged: false, unstaged: true }],
      branch: async () => [],
      commit: async () => [],
      resolveCommit: async () => null,
      branchCommits: async () => [],
      agentChangelistPaths: async () => null,
    },
  })
  await other.tool('editor.open').handler({ files: [{ path: 'src/a.ts', view: 'diff' }] }, agent)
  assert.equal(other.reveals[0]?.diff?.elsewhere, true)
})

test('a paired device cannot open a file outside the workspace', async () => {
  const { tool, reveals } = build()
  const remote: McpConnectionContext = {
    metadata: { kind: 'remote-tailnet', workspaceId: 'ws-1', agentId: 'agent-7', deviceId: 'android-phone' },
  }
  const body = structured(await tool('editor.open').handler({ files: [{ path: join(outside, 'fix.patch') }] }, remote))
  const [file] = body.files as Array<Record<string, unknown>>
  assert.equal(file.status, 'refused')
  assert.equal(file.reason, 'outside_workspace')
  assert.equal(reveals.length, 0, 'nothing to show, so no window is asked')
})

// The diff view draws a working-tree file as it is on disk: an untracked
// link in the checkout to a file elsewhere would draw that file on the
// person's screen, which `editor.open` refuses for the same path.
test.runIf(process.platform !== 'win32')(
  'open_diff does not show a changed file that is a link out of the workspace',
  async () => {
    const escape = join(repo, 'src', 'escape.txt')
    await symlink(join(outside, 'other.txt'), escape).catch(() => undefined)
    // A second name (a hard link) for the same file elsewhere: no real path shows it.
    const secondName = join(repo, 'src', 'second-name.txt')
    await link(join(outside, 'other.txt'), secondName).catch(() => undefined)
    const workingTree = async () =>
      ['src/escape.txt', 'src/second-name.txt', 'src/a.ts'].map((relativePath) => ({
        relativePath,
        staged: false,
        unstaged: true,
      }))
    const { tool, reveals } = build({
      diff: {
        workingTree,
        branch: async () => [],
        commit: async () => [],
        resolveCommit: async () => null,
        branchCommits: async () => [],
        agentChangelistPaths: async () => null,
      },
    })
    const remote: McpConnectionContext = {
      metadata: { kind: 'remote-tailnet', workspaceId: 'ws-1', deviceId: 'android-phone' },
    }

    const named = await tool('editor.open_diff').handler({ only: 'all', paths: ['src/escape.txt'] }, remote)
    assert.equal(named.isError, true)
    assert.equal((structured(named).error as { code: string }).code, 'outside_workspace')
    assert.equal(reveals.length, 0, 'nothing is drawn')

    const mixed = structured(
      await tool('editor.open_diff').handler({ only: 'all', paths: ['src/escape.txt', 'src/a.ts'] }, remote),
    )
    assert.deepEqual(
      (mixed.files as Array<Record<string, unknown>>).map((file) => [file.displayPath, file.status, file.reason]),
      [
        ['src/a.ts', 'opened', null],
        ['src/escape.txt', 'refused', 'outside_workspace'],
      ],
    )
    assert.deepEqual(reveals[0]?.diff?.paths, ['src/a.ts'])

    // Unnamed, the view lists what is left, and lands on it.
    await tool('editor.open_diff').handler({ only: 'all' }, remote)
    assert.deepEqual(reveals[1]?.diff?.paths, ['src/a.ts'])
    assert.equal(reveals[1]?.diff?.focusPath, `${repo}/src/a.ts`)
    // An agent here is held to its own checkouts the same way; it runs as the
    // person, so a second name is shown to it.
    await tool('editor.open_diff').handler({ only: 'all' }, agent)
    assert.deepEqual(reveals[2]?.diff?.paths, ['src/second-name.txt', 'src/a.ts'])
    const linked = await tool('editor.open_diff').handler({ only: 'all', paths: ['src/second-name.txt'] }, remote)
    assert.equal((structured(linked).error as { code: string }).code, 'outside_workspace')
    await rm(escape)
    await rm(secondName)
  },
)

test('the arguments are checked before anything is resolved', async () => {
  const { tool } = build()
  const open = tool('editor.open')
  assert.equal((await open.handler({ files: [] }, agent)).isError, true)
  assert.equal((await open.handler({ files: Array(9).fill({ path: 'src/a.ts' }) }, agent)).isError, true)
  assert.equal((await open.handler({ files: [{ path: 'src/a.ts', range: { startLine: 0 } }] }, agent)).isError, true)
  // Bound connections cannot reach into another workspace.
  const other = await open.handler({ files: [{ path: 'src/a.ts' }], workspaceId: 'ws-2' }, agent)
  assert.equal(structured(other).error && (structured(other).error as { code: string }).code, 'forbidden')
})

test('open_diff shows the agent its own changes by default, narrowed by paths, with the totals', async () => {
  const { tool, reveals } = build()
  const result = await tool('editor.open_diff').handler(
    { paths: ['src/b.ts', 'src/a.ts', 'README.md'], focus: { path: 'src/b.ts', range: { startLine: 7 } } },
    agent,
  )
  const body = structured(result)
  assert.equal(body.fileCount, 2)
  assert.equal(body.totalChangedFiles, 40)
  assert.equal(body.repoRoot, repo)
  const files = body.files as Array<Record<string, unknown>>
  assert.deepEqual(
    files.map((file) => [file.displayPath, file.status]),
    [
      ['src/b.ts', 'opened'],
      ['src/a.ts', 'opened'],
      ['README.md', 'refused'],
    ],
  )
  const diff = reveals[0].diff
  assert.ok(diff)
  assert.equal(diff.changelistId, changelistOwnerId({ workspaceId: 'ws-1', agentId: 'agent-7' }))
  assert.deepEqual(diff.paths, ['src/b.ts', 'src/a.ts'])
  // "Showing 2 of 3": the view without `paths` is the agent's own three files.
  assert.equal(diff.totalChangedFiles, 3)
  assert.equal(diff.focusPath, `${repo}/src/b.ts`)
  assert.deepEqual(diff.focusRange, { startLine: 7 })
  assert.deepEqual(diff.step, { kind: 'uncommitted' })
  // The files the view holds, for a client that draws the diff from the chat's server.
  assert.deepEqual(diff.files, ['src/b.ts', 'src/a.ts'])
})

test('open_diff: all changes, a branch view, and a commit that must be one of the branch steps', async () => {
  const { tool, reveals } = build()
  const all = structured(await tool('editor.open_diff').handler({ only: 'all' }, agent))
  assert.equal(all.fileCount, 40)
  assert.equal(reveals[0].diff?.changelistId, null)

  const branch = structured(await tool('editor.open_diff').handler({ changes: 'branch' }, agent))
  assert.equal(branch.fileCount, 2)
  assert.deepEqual(reveals[1].diff?.step, { kind: 'span' })

  const commit = structured(await tool('editor.open_diff').handler({ changes: 'commit', commit: 'abc1234' }, agent))
  assert.equal(commit.fileCount, 1)
  assert.deepEqual(reveals[2].diff?.step, { kind: 'commit', hash: 'a'.repeat(40) })

  const offBranch = await tool('editor.open_diff').handler({ changes: 'commit', commit: 'offbranch' }, agent)
  assert.equal(offBranch.isError, true)
  const flag = await tool('editor.open_diff').handler({ changes: 'commit', commit: '--output=/tmp/x' }, agent)
  assert.equal(flag.isError, true)
})

test('open_diff with nothing of the agent’s own says so instead of opening an empty viewer', async () => {
  const { tool, reveals } = build({
    diff: {
      workingTree: async () => [{ relativePath: 'other/x.ts', staged: false, unstaged: true }],
      branch: async () => [],
      commit: async () => [],
      resolveCommit: async () => null,
      branchCommits: async () => [],
      agentChangelistPaths: async () => null,
    },
  })
  const result = await tool('editor.open_diff').handler({}, agent)
  assert.equal(result.isError, true)
  assert.match(JSON.stringify(result.structuredContent), /only: \\"all\\"/)
  assert.equal(reveals.length, 0)
})

test('editor.state reports what the window showing the workspace shows', async () => {
  const { tool } = build({ hasPendingReveal: () => true })
  const body = structured(await tool('editor.state').handler({}, agent))
  assert.equal(body.visible, true)
  assert.equal(body.appFocused, false)
  assert.equal((body.active as { path: string }).path, join(repo, 'src', 'a.ts'))
  assert.deepEqual(body.openFiles, [join(repo, 'src', 'a.ts')])
  assert.equal(body.pendingForOwner, 1)

  const { tool: headless } = build({ queryState: async () => null })
  const none = structured(await headless('editor.state').handler({}, agent))
  assert.equal(none.visible, false)
  assert.equal(none.active, null)
})

test('a paired device is sent the real file inside the workspace', async () => {
  const { tool, reveals } = build()
  const remote: McpConnectionContext = {
    metadata: { kind: 'remote-tailnet', workspaceId: 'ws-1', agentName: 'Claude', deviceName: 'android-phone' },
  }
  await tool('editor.open').handler({ files: [{ path: 'src/a.ts' }] }, remote)
  assert.equal(reveals[0].files[0].path, join(repo, 'src', 'a.ts'))
})
