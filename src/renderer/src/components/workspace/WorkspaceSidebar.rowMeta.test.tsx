import assert from 'node:assert/strict'

import type { ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'

import { meshPanesOf, groupKeyOf } from './sidebar/folderGroups'
import { AttentionPulse, WorkingSeatMark } from './sidebar/rowParts'
import { TerminalLineView } from './sidebar/TerminalLineView'
import type { Workspace } from '../../../../shared/workspace'
import type { TerminalLine } from './terminalLines'
import type { BranchPullRequest } from '../../../../shared/git/pull-request'
import { afterAll, beforeAll, test, vi } from 'vitest'

// A row's terminal lines: one per live terminal. Each has the agent's mark,
// its pull request, the files it changed and the seat. The branch is no
// longer drawn on the line (owner request 2026-12-18); the card names it. The
// terminal's name rides on the mark, not the line. Pure props in, markup out — the sidebar's
// own suites cover the tree semantics.

// The diff stat now hangs off the kit's Tooltip, whose useLayoutEffect is a
// no-op under the static renderer; React says so once per render, and that
// warning is the one line of noise this suite filters.
const consoleError = console.error
beforeAll(() => {
  console.error = (...args: unknown[]) => {
    if (typeof args[0] === 'string' && args[0].includes('useLayoutEffect does nothing on the server')) return
    consoleError(...args)
  }
})
afterAll(() => {
  console.error = consoleError
})

const line = (over: Partial<TerminalLine> = {}): TerminalLine => ({
  key: 's1',
  kind: 'agent',
  cli: 'claude-code',
  name: 'Conor Kirby',
  machineName: null,
  branch: 'main',
  worktree: false,
  cwd: null,
  removed: false,
  additions: 0,
  deletions: 0,
  changedFiles: 0,
  files: null,
  diffScope: 'folder',
  activeSubagents: 0,
  pullRequests: [],
  working: false,
  workingSince: null,
  needsInput: false,
  failed: false,
  idleSince: null,
  idleLabel: 'Idle',
  ...over,
})

const NOW = 1_700_000_000_000

function view(
  over: Partial<TerminalLine> = {},
  props: { seatOverlay?: ReactNode; disambiguate?: boolean; dim?: boolean; rowOwnsStatus?: boolean } = {},
) {
  return renderToStaticMarkup(<TerminalLineView line={line(over)} now={NOW} {...props} />)
}

test('a line is mark · seat with no branch; the mark names the terminal and its runtime', () => {
  const markup = view({ branch: 'agent/chat-qh6y', worktree: true, cwd: '/repo/.wt/qh6y' })
  assert.match(markup, /role="img" aria-label="Conor Kirby · Claude Code"/, 'the mark says who, and which runtime')
  assert.doesNotMatch(markup, /Conor Kirby<\/span>/, 'the name is the mark’s, not line text')
  assert.doesNotMatch(markup, /agent\/chat-qh6y/, 'the branch is the card’s, not the line’s')
  assert.doesNotMatch(markup, /data-row-pull-request/, 'and a chat with no pull request draws none')
  assert.doesNotMatch(markup, /open terminal/, 'no head pile, no count: the lines are the count')
})

test('a plain shell wears the prompt mark and is called Terminal; a remote pane wears the machine', () => {
  const shell = view({ kind: 'shell', cli: null, name: 'Terminal' })
  assert.match(shell, /aria-label="Terminal"/)
  assert.match(shell, /M2 2\.5L4\.5 5L2 7\.5/, 'the prompt mark, drawn, not typed')
  const pane = view({ kind: 'remote', cli: null, name: null, machineName: 'air.local' })
  assert.match(pane, /aria-label="Remote terminal"/)
  assert.match(pane, /aria-label="Remote: air\.local"/, 'the machine is the glyph’s accessible name')
  assert.doesNotMatch(pane, /air\.local<\/span>/, 'and not line text')
  const local = view()
  assert.doesNotMatch(local, /Remote:/, 'local is the unmarked default')
})

test("a background row's line recedes with its title — nothing on it outshines the name", () => {
  // Contrast-for-quiet-chats, 2026-09-07: nothing on a dimmed row's line may
  // read brighter than the chat's own name above it.
  const dim = view({ pullRequests: [pullRequest({ number: 418 })] }, { dim: true })
  assert.match(dim, /text-\[color:var\(--text-disabled\)\]/, 'the line drops a step below the dimmed title')
  assert.match(dim, /flex shrink-0 items-center opacity-60/, 'and its pull request steps back with it')
  assert.match(dim, /#418/, 'the pull request is still there — dimmer, not gone') // design-tokens-allow: a pull request number, not a colour
})

test('when the row owns the status, the line stops saying it — once per row, not twice', () => {
  // The flat stream puts the clock and the working mark on the row's project
  // line. The line under it used to say both again six pixels
  // away, so a working chat read "••• 2m" twice.
  const working = view({ working: true, workingSince: NOW - 120_000 }, { rowOwnsStatus: true })
  assert.doesNotMatch(working, /Agent working/, 'no second working mark')
  assert.doesNotMatch(working, /2m/, 'and no second elapsed clock')

  const idle = view({ idleSince: NOW - 600_000, idleLabel: 'Idle' }, { rowOwnsStatus: true })
  assert.doesNotMatch(idle, /10m/, 'no second idle clock either')
  assert.match(view({ idleSince: NOW - 600_000, idleLabel: 'Idle' }), /10m/, 'the tree keeps it on the line')

  // What survives: which terminal is waiting, on a row with more than one.
  const waiting = view({ needsInput: true }, { rowOwnsStatus: true, disambiguate: true })
  assert.match(waiting, /Needs your input/, 'a multi-terminal row still says which line is waiting')
  const lone = view({ needsInput: true }, { rowOwnsStatus: true })
  assert.match(lone, /sr-only[^>]*>Needs your input/, 'a single line says it in words alone — the row wash is the mark')
})

test('a removed directory says so instead of a branch', () => {
  const markup = view({ branch: null, removed: true, cwd: '/repo/.claude/worktrees/gone' })
  assert.match(markup, />Removed</)
  assert.doesNotMatch(markup, /font-mono/)
})

test('truncation is an ordered give-way: the words yield, never mark / pull request / diff / seat', () => {
  // The diff draws from the line's file breakdown; line counts alone draw nothing.
  const markup = view({
    files: { added: 1, updated: 3, removed: 1 },
    diffScope: 'worktree',
    pullRequests: [pullRequest({ number: 418 })],
    text: 'I have confirmed the listing requirements and the remaining steps',
  })
  assert.match(markup, /min-w-0 flex-1 truncate/, 'the words take what is left and truncate')
  assert.match(markup, /flex shrink-0 items-center/, 'the pull request never shrinks')
  assert.match(markup, /size-icon-sm shrink-0/, 'the mark never shrinks')
  assert.match(markup, /inline-flex shrink-0/, 'the diff never shrinks')
  assert.match(markup, /ml-auto flex h-5 shrink-0/, 'nor the seat')
  // The seat is as wide as what it says; on hover the one action is drawn over it.
  assert.doesNotMatch(markup, /group-hover:min-w-/, 'it does not widen on hover')
  assert.match(markup, /overflow-hidden/, 'the line clips rather than spilling past the gutter')
})

// The pull request on the line, where the branch used to be (owner request
// 2026-12-18): its number and its state in words, with no tooltip, because
// the row's card is its one hover surface.
const pullRequest = (over: Partial<BranchPullRequest> & { number: number }): BranchPullRequest => ({
  url: `https://github.com/acme/builddog/pull/${over.number}`,
  repoKey: 'github.com/acme/builddog',
  repoName: 'builddog',
  title: `Pull request ${over.number}`,
  state: 'open',
  isDraft: false,
  openedAt: NOW - 3_600_000,
  stateAt: NOW,
  onSessionBranch: true,
  ...over,
})

test('a line wears its pull request: the number and whether it is open or merged', () => {
  const open = view({ branch: 'agent/ext-icon-notification', pullRequests: [pullRequest({ number: 418 })] })
  assert.match(open, /data-row-pull-request="https:\/\/github\.com\/acme\/builddog\/pull\/418"/)
  assert.match(open, />#418<\/span><span>open</, 'the number, then the state in words') // design-tokens-allow: a pull request number, not a colour
  assert.match(open, /aria-label="Pull request 418, open\. Open it on GitHub"/, 'said in full to a screen reader')
  assert.doesNotMatch(open, /agent\/ext-icon-notification/, 'the branch is not drawn')

  const merged = view({ pullRequests: [pullRequest({ number: 418, state: 'merged' })] })
  assert.match(merged, />#418<\/span><span>merged</) // design-tokens-allow: a pull request number, not a colour
  const draft = view({ pullRequests: [pullRequest({ number: 418, isDraft: true })] })
  assert.match(draft, />#418<\/span><span>draft</) // design-tokens-allow: a pull request number, not a colour

  // The newest one still open is the one the line wears.
  const both = view({
    pullRequests: [
      pullRequest({ number: 418, state: 'merged', openedAt: NOW - 7_200_000 }),
      pullRequest({ number: 420, openedAt: NOW - 3_600_000 }),
    ],
  })
  assert.match(both, />#420<\/span><span>open</) // design-tokens-allow: a pull request number, not a colour
  assert.doesNotMatch(both, /#418/) // design-tokens-allow: a pull request number, not a colour
})

test('a removed directory says so in place of the pull request', () => {
  const markup = view({ removed: true, branch: null, pullRequests: [pullRequest({ number: 418 })] })
  assert.match(markup, />Removed</)
  assert.doesNotMatch(markup, /#418/) // design-tokens-allow: a pull request number, not a colour
})

test('each scope claims exactly what its checkout supports, in FILES', () => {
  // Owner decision 2026-09-09: the summary level counts files — "+3 −1" is
  // three files added or updated and one removed. Lines survive only where a
  // single file is in view (the conversation peek's rows, the diff viewer),
  // and the line's own line counts are no longer drawn anywhere on it.
  const folder = view({
    additions: 246,
    deletions: 94,
    files: { added: 0, updated: 4, removed: 0 },
    diffScope: 'folder',
  })
  assert.match(folder, /4 files updated — uncommitted in this folder/)
  assert.doesNotMatch(folder, /[+−](246|94)\b/, 'the line counts are not the summary\u2019s unit any more')
  assert.match(folder, /opacity-60/, 'drawn quieter than attributable work')
  assert.doesNotMatch(folder, /by this terminal/, 'never claims the repo’s numbers as the terminal’s')
  assert.doesNotMatch(folder, /title=/, 'no native title attribute anywhere on the stat')

  const own = view({ files: { added: 2, updated: 1, removed: 1 }, diffScope: 'worktree', worktree: true })
  assert.match(own, /\+3/, 'added and updated are one number on the line')
  assert.match(own, /−1/, 'a true minus sign, and the removals beside it')
  assert.match(own, /2 files added, 1 updated, 1 removed — changed by this terminal/)
  assert.doesNotMatch(own, /opacity-60/)

  const shared = view({ branch: 'feat/y', files: { added: 5, updated: 0, removed: 0 }, diffScope: 'branch' })
  assert.match(shared, /5 files added — changed on feat\/y/)
  assert.doesNotMatch(shared, /opacity-60/, 'branch work is not a degraded reading')
  assert.doesNotMatch(shared, /changed by this terminal/, 'a shared checkout never claims sole authorship')
  assert.match(shared, /--tone-good/, 'what the checkout gained, in the good tone')
  assert.match(shared, /--tone-error/, 'what it lost, in the danger tone')
  assert.match(shared, /tabular-nums/, 'a column of them lines up')

  const branchless = view({ branch: null, files: { added: 1, updated: 0, removed: 0 }, diffScope: 'branch' })
  assert.match(branchless, /1 file added — changed on this branch/, 'one file is one file')

  // The fourth scope (owner ruling 2026-09-09): a branch that has LANDED by
  // squash merge, where the span would still read the whole feature, so the
  // line shows what the checkout still carries and names the pull request that
  // moved it. Attributable work, so it draws at full strength.
  const landed = view({
    branch: 'feat/y',
    changedFiles: 2,
    files: { added: 1, updated: 1, removed: 0 },
    diffScope: 'landed',
    pullRequests: [pullRequest({ number: 418, state: 'merged' })],
  })
  assert.match(
    landed,
    // design-tokens-allow: the literal is a pull request NUMBER in the line's own words, not a colour
    /1 file added, 1 updated — uncommitted here since pull request #418 was merged/,
    'and the reason is spoken, not only hovered',
  )
  assert.doesNotMatch(landed, /opacity-60/, 'what the checkout still carries is not a degraded reading')
  assert.doesNotMatch(
    landed,
    /in this folder|on this branch|by this terminal/,
    'it claims the checkout since the merge, nothing else',
  )

  // The chip is gated on the NUMBERS, not on the scope: a landed branch with a
  // clean checkout draws no chip at all, which is the honest drawing of "the
  // work is in, nothing is outstanding".
  const zeros = view({ files: { added: 0, updated: 0, removed: 0 }, diffScope: 'landed' })
  assert.doesNotMatch(
    zeros,
    /files added|file added|No files changed/,
    'no phantom +0 −0 chip, whatever the scope says',
  )
  assert.match(landed, /file added/, 'and the same view does draw one when files moved')

  // The one that matters most: a summary with LINES but no file breakdown — an
  // older main, a span git could not read, a remote row — draws NOTHING here.
  // Drawing its line counts would put a different unit in the same place.
  const linesOnly = view({ additions: 202, deletions: 122, changedFiles: 9, files: null, diffScope: 'branch' })
  assert.doesNotMatch(linesOnly, /--tone-good/, 'no chip at all without a breakdown to draw')
  assert.doesNotMatch(linesOnly, /[+−](202|122)\b/, 'and never the lines in its place')
})

test('the seat is the line’s own: the working mark, or how long idle', () => {
  // The working clock is the window's own, ticking without the row: `now` is
  // the idle seat's. Frozen, so a slow run cannot read a fifth second.
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(NOW)
  try {
    const working = view({ working: true, workingSince: NOW - 4_000 })
    assert.match(working, /aria-label="Agent working"/)
    assert.doesNotMatch(working, /4s|Working for/, 'the dots alone: how long is in the closed tooltip')
  } finally {
    vi.useRealTimers()
  }
  const idle = view({ idleSince: NOW - 2 * 60 * 60_000 })
  assert.match(idle, /2h/, 'the idle time renders where the row put it')
  assert.match(idle, /sr-only">Idle 2h ago/)
  assert.doesNotMatch(idle, /--tone-good/, 'no phantom +0')
  const paused = view({ idleSince: NOW - 60_000, idleLabel: 'Paused' })
  assert.match(paused, /sr-only">Paused 1m ago/)
  const failed = view({ failed: true, idleSince: NOW - 1_000 })
  assert.match(failed, /aria-label="Agent failed"/)
})

test('a waiting line wears the warn dot only when the row has to say which line', () => {
  const alone = view({ needsInput: true })
  assert.doesNotMatch(alone, /aria-label="Needs your input"/, 'one line: the row’s gold surface is the mark')
  assert.match(alone, /sr-only">Needs your input/, 'still said in words')
  const among = view({ needsInput: true }, { disambiguate: true })
  assert.match(among, /aria-label="Needs your input"/)
})

test('the row’s revealed actions ride the first line’s seat, whose content steps aside for them', () => {
  const markup = view({ idleSince: NOW - 60_000 }, { seatOverlay: <span className="absolute">actions</span> })
  assert.match(markup, /group-hover:opacity-0 group-focus-within:opacity-0/, 'the seat content yields on hover')
  assert.match(markup, /actions/)
  assert.doesNotMatch(view({ idleSince: NOW - 60_000 }), /group-hover:opacity-0/, 'a later line keeps its seat')
})

test('a working seat shows the dots alone, and runs no clock while nobody reads the time', () => {
  const markup = renderToStaticMarkup(<WorkingSeatMark label="Agent working" since={NOW - 4_000} />)
  assert.match(markup, /Agent working/, 'the mark says working, in words a screen reader reads')
  assert.doesNotMatch(markup, /4s|Working for/, 'the time is only in the tooltip, which is closed')
})

test('the attention flash is one-shot: nothing on first paint, and never on the way out', () => {
  // The first render never pulses — a row that is ALREADY waiting when the
  // sidebar paints must not flash; motion means "just changed".
  assert.equal(renderToStaticMarkup(<AttentionPulse active resetKey="w1" />), '')
  assert.equal(renderToStaticMarkup(<AttentionPulse active={false} resetKey="w1" />), '')
  // The green twin obeys the same rule.
  assert.equal(renderToStaticMarkup(<AttentionPulse active resetKey="w1" tone="good" />), '')
})

test('meshPanesOf finds the mounted remote panes, CLI mark when the tab carries one', () => {
  // A chat's layout, as its view holds it.
  const layoutModel = {
    layout: {
      type: 'tabset',
      children: [
        {
          type: 'tab',
          id: 'mesh-conversation:c1:rw1:a1',
          component: 'mesh-conversation',
          config: {
            connectionId: 'c1',
            machineName: 'Air',
            remoteWorkspaceId: 'rw1',
            remoteAgentId: 'a1',
            remoteSessionId: 'conversation:rw1:a1',
            title: 'First chat',
            cli: 'codex',
          },
        },
        {
          type: 'tab',
          id: 'mesh-conversation:c1:rw1:a2',
          component: 'mesh-conversation',
          config: {
            connectionId: 'c1',
            machineName: 'Air',
            remoteWorkspaceId: 'rw1',
            remoteAgentId: 'a2',
            remoteSessionId: 'conversation:rw1:a2',
            title: 'Second chat',
          },
        },
      ],
    },
  }
  const panes = meshPanesOf(layoutModel)
  assert.deepEqual(panes, [
    { tabId: 'mesh-conversation:c1:rw1:a1', machineName: 'Air', cli: 'codex' },
    { tabId: 'mesh-conversation:c1:rw1:a2', machineName: 'Air' },
  ])
})

test('a persisted mesh-terminal tab is stale: no pane, and no grouping of its own', () => {
  const stale = {
    folderPath: null,
    layoutModel: {
      layout: {
        type: 'tabset',
        children: [
          {
            type: 'tab',
            id: 'mesh-terminal:c1:s1',
            component: 'mesh-terminal',
            config: { connectionId: 'c1', machineName: 'Air', remoteSessionId: 's1', cli: 'codex' },
          },
        ],
      },
    },
  }
  assert.deepEqual(meshPanesOf(stale.layoutModel), [])
  assert.equal(groupKeyOf(stale as unknown as Workspace), '__no_folder__')
})

test('a worktree row groups under the project it was cut from, not under its own slug', () => {
  const parent = {
    folderPath: '/home/dev/projects/builddog',
    layoutModel: { layout: { type: 'row', children: [] } },
  } as unknown as Workspace
  const parentKey = groupKeyOf(parent)
  assert.equal(parentKey, '/home/dev/projects/builddog')

  // The row the Worktree manager writes today: it carries the project it came
  // from explicitly, so no path convention has to be trusted.
  const declared = {
    folderPath: '/home/dev/projects/.builddog-worktrees/builddog/perf-review-wholesale',
    worktree: { branch: 'wt/perf-review-wholesale', repoRoot: '/home/dev/projects/builddog' },
    layoutModel: { layout: { type: 'row', children: [] } },
  } as unknown as Workspace
  assert.equal(groupKeyOf(declared), parentKey, 'the recorded project is the header')

  // A row written before that field existed: the container convention says
  // where it came from — `<parent>/.builddog-worktrees/<repo>/<slug>`.
  const legacyWorktree = {
    folderPath: '/home/dev/projects/.builddog-worktrees/builddog/perf-review-wholesale',
    worktree: { branch: 'wt/perf-review-wholesale' },
    layoutModel: { layout: { type: 'row', children: [] } },
  } as unknown as Workspace
  assert.equal(groupKeyOf(legacyWorktree), parentKey, 'derived from the container path when nothing was recorded')

  // A row whose folderPath is ALREADY the parent project, with no worktree
  // marker, files under that project unchanged.
  const atProjectRoot = {
    folderPath: '/home/dev/projects/builddog',
    layoutModel: { layout: { type: 'row', children: [] } },
  } as unknown as Workspace
  assert.equal(groupKeyOf(atProjectRoot), parentKey, 'a row at the project root stays filed under it')

  // And the rows that were never worktrees keep exactly the keys they had.
  const plain = {
    folderPath: '/Users/me/App/',
    layoutModel: { layout: { type: 'row', children: [] } },
  } as unknown as Workspace
  assert.equal(groupKeyOf(plain), '/users/me/app')
  const mesh = {
    folderPath: null,
    layoutModel: {
      layout: {
        type: 'tabset',
        children: [{ type: 'tab', component: 'mesh-conversation', config: { machineName: 'Mini' } }],
      },
    },
  } as unknown as Workspace
  // A row with no folder of its own has no header of its own, whatever its
  // panes show: chats on other machines file by their own project instead.
  assert.equal(groupKeyOf(mesh), '__no_folder__')

  // A folder of nothing but whitespace is no folder, and has to be no folder
  // to every reader: the project resolver trims it away, so a key that kept it
  // would file the row under a header spelled out of spaces.
  const blank = { folderPath: '   ', layoutModel: { layout: { type: 'row', children: [] } } } as unknown as Workspace
  assert.equal(groupKeyOf(blank), '__no_folder__')
})
