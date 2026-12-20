import assert from 'node:assert/strict'
import {
  formatDroppedPathsForTerminal,
  pasteDroppedCommitIntoTerminal,
  sendFileDropToTerminal,
  setCommitDropData,
  type FileDropPayload,
} from './terminalDrop'
import { test, vi } from 'vitest'
import { terminalsDouble } from '../studio/terminals.double'

vi.mock('../studio/terminals', () => import('../studio/terminals.double'))

test('terminalDrop', async () => {
  function payload(path: string, rootPath = 'C:\\repo'): FileDropPayload {
    return {
      version: 1,
      workspaceId: 'workspace-1',
      rootPath,
      files: [{ path, name: path.split(/[/\\]/).at(-1) ?? path }],
    }
  }

  function directoryPayload(path: string, rootPath = 'C:\\repo'): FileDropPayload {
    return {
      version: 1,
      workspaceId: 'workspace-1',
      rootPath,
      files: [{ path, name: path.split(/[/\\]/).at(-1) ?? path, isDir: true }],
    }
  }

  function session(input: Partial<TerminalSessionSnapshot>): TerminalSessionSnapshot {
    return {
      sessionId: 'session-1',
      processAlive: true,
      kind: 'terminal',
      startedAt: 1,
      lastOutputAt: null,
      lastInputAt: null,
      lastVisibleAt: null,
      activity: { kind: 'idle', since: 1 },
      exitedAt: null,
      outputBufferLength: 0,
      retainedOutputBytes: 0,
      visible: true,
      suspended: false,
      fileChanges: [],
      activeSubagents: 0,
      contextUsage: null,
      reapExempt: false,
      ...input,
    }
  }

  assert.equal(
    formatDroppedPathsForTerminal(
      payload('C:\\repo\\src\\main.ts'),
      session({ cwd: 'C:\\repo', pathStyle: 'windows' }),
    ),
    "'src\\main.ts'",
  )

  assert.equal(
    formatDroppedPathsForTerminal(
      payload('C:\\repo\\assets\\hero image.png'),
      session({ cwd: 'C:\\repo', pathStyle: 'wsl' }),
    ),
    "'assets/hero image.png'",
  )

  assert.equal(
    formatDroppedPathsForTerminal(
      payload('C:\\Repo\\Assets\\HeroImage.PNG', 'C:\\Repo'),
      session({ cwd: 'C:\\Repo', pathStyle: 'wsl' }),
    ),
    "'Assets/HeroImage.PNG'",
  )

  assert.equal(
    formatDroppedPathsForTerminal(
      payload('C:\\Repo\\Assets\\HeroImage.PNG', 'C:\\Repo'),
      session({ cwd: 'C:\\Repo', pathStyle: 'windows' }),
    ),
    "'Assets\\HeroImage.PNG'",
  )

  assert.equal(
    formatDroppedPathsForTerminal(
      payload('/home/alex/repo/src/main.ts', '/home/alex/repo'),
      session({ cwd: '/home/alex/repo', pathStyle: 'posix' }),
    ),
    "'src/main.ts'",
  )

  assert.equal(
    formatDroppedPathsForTerminal(
      directoryPayload('C:\\repo\\src\\renderer', 'C:\\repo'),
      session({ cwd: 'C:\\repo\\.worktrees\\agent-1', pathStyle: 'windows' }),
    ),
    "'src\\renderer'",
  )

  assert.equal(
    formatDroppedPathsForTerminal(
      directoryPayload('/home/alex/repo/src/renderer', '/home/alex/repo'),
      session({ cwd: '/home/alex/repo/.worktrees/agent-1', pathStyle: 'posix' }),
    ),
    "'src/renderer'",
  )

  assert.equal(
    formatDroppedPathsForTerminal(payload('C:\\other\\image.png'), session({ cwd: 'C:\\repo', pathStyle: 'wsl' })),
    "'/mnt/c/other/image.png'",
  )

  // A session with no recorded style, sitting on a bare drive root, is a WSL
  // shell: the shared mount check reads `/mnt/c` as the C: drive, so a file on
  // it drops as a path relative to that root rather than as `C:/…`.
  assert.equal(
    formatDroppedPathsForTerminal(payload('C:\\other\\image.png'), session({ cwd: '/mnt/c' })),
    "'other/image.png'",
  )

  assert.equal(
    formatDroppedPathsForTerminal(
      {
        version: 1,
        workspaceId: 'workspace-1',
        rootPath: '/repo',
        files: [
          { path: "/repo/it's.png", name: "it's.png" },
          { path: '/repo/two words.txt', name: 'two words.txt' },
        ],
      },
      session({ cwd: '/repo', pathStyle: 'posix' }),
    ),
    `'it'"'"'s.png' 'two words.txt'`,
  )

  assert.equal(
    formatDroppedPathsForTerminal(
      payload('/repo/bad\nname.txt', '/repo'),
      session({ cwd: '/repo', pathStyle: 'posix' }),
    ),
    '',
  )

  const agentSession = (input: Partial<TerminalSessionSnapshot> = {}): TerminalSessionSnapshot =>
    session({ kind: 'agent', cli: 'claude-code', executionMode: 'current_workspace', ...input })

  // --- sendFileDropToTerminal -------------------------------------------------

  type TerminalWriteCall = { sessionId: string; data: string }

  function bracketedPaste(text: string): string {
    return `\x1b[200~${text}\x1b[201~`
  }

  function installTerminalsStub(sessions: TerminalSessionSnapshot[]): TerminalWriteCall[] {
    const writes: TerminalWriteCall[] = []
    terminalsDouble.listTerminals = async () => sessions
    terminalsDouble.writeTerminal = async (sessionId: string, data: string) => {
      writes.push({ sessionId, data })
    }
    return writes
  }

  async function testAgentGetsQuotedRelativePath(): Promise<void> {
    const writes = installTerminalsStub([agentSession({ cwd: '/repo', pathStyle: 'posix' })])

    const sent = await sendFileDropToTerminal({
      payload: payload('/repo/notes/item.md', '/repo'),
      sessionId: 'session-1',
      workspaceId: 'workspace-1',
    })

    assert.deepEqual(sent, { ok: true, text: "'notes/item.md'" })
    assert.deepEqual(writes, [{ sessionId: 'session-1', data: bracketedPaste("'notes/item.md'") }])
  }

  async function testWorktreeSessionGetsAbsolutePath(): Promise<void> {
    const writes = installTerminalsStub([
      agentSession({
        executionMode: 'worktree',
        worktreePath: '/repo/.worktrees/a',
        cwd: '/repo/.worktrees/a',
        pathStyle: 'posix',
      }),
    ])

    const sent = await sendFileDropToTerminal({
      payload: payload('/repo/notes/item.md', '/repo'),
      sessionId: 'session-1',
      workspaceId: 'workspace-1',
    })

    assert.deepEqual(sent, { ok: true, text: "'/repo/notes/item.md'" })
    assert.deepEqual(writes, [{ sessionId: 'session-1', data: bracketedPaste("'/repo/notes/item.md'") }])
  }

  async function testDeadSessionReturnsExplicitError(): Promise<void> {
    const writes = installTerminalsStub([agentSession({ processAlive: false, cwd: '/repo', pathStyle: 'posix' })])

    const sent = await sendFileDropToTerminal({
      payload: payload('/repo/notes/item.md', '/repo'),
      sessionId: 'session-1',
      workspaceId: 'workspace-1',
    })

    assert.deepEqual(sent, { ok: false, message: 'Terminal session is no longer running.' })
    assert.deepEqual(writes, [])
  }

  async function testWorkspaceMismatchRejectsBeforeWrite(): Promise<void> {
    const writes = installTerminalsStub([agentSession({ cwd: '/repo', pathStyle: 'posix' })])

    const sent = await sendFileDropToTerminal({
      payload: payload('/repo/notes/item.md', '/repo'),
      sessionId: 'session-1',
      workspaceId: 'workspace-2',
    })

    assert.deepEqual(sent, {
      ok: false,
      message: 'Drop files into a terminal from the same workspace.',
    })
    assert.deepEqual(writes, [])
  }

  const suiteRun = testAgentGetsQuotedRelativePath()
    .then(testWorktreeSessionGetsAbsolutePath)
    .then(testDeadSessionReturnsExplicitError)
    .then(testWorkspaceMismatchRejectsBeforeWrite)
    .then(() => {
      console.log('terminalDrop: ok')
    })

  await suiteRun
})

test("a commit dropped onto a shell on another machine goes to that machine's terminals, not this window's", async () => {
  const data = new Map<string, string>()
  const dataTransfer = {
    effectAllowed: 'none',
    setData: (type: string, value: string) => void data.set(type, value),
    getData: (type: string) => data.get(type) ?? '',
  } as unknown as DataTransfer
  setCommitDropData(dataTransfer, 'abc1234')
  const written: Array<[string, string]> = []
  terminalsDouble.listTerminals = async () => {
    throw new Error('the window was asked')
  }
  const result = await pasteDroppedCommitIntoTerminal({
    dataTransfer,
    sessionId: 'terminal-t1',
    terminals: {
      listTerminals: async () =>
        [{ sessionId: 'terminal-t1', processAlive: true }] as unknown as TerminalSessionSnapshot[],
      writeTerminal: async (sessionId, text) => {
        written.push([sessionId, text])
        return true
      },
    },
  })
  assert.deepEqual(result, { ok: true, text: 'abc1234' })
  assert.deepEqual(written, [['terminal-t1', '\x1b[200~abc1234\x1b[201~']])
})
