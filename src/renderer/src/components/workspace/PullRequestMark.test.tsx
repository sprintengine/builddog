import assert from 'node:assert/strict'

import { JSDOM } from 'jsdom'

import { pullRequestStateLabel, type BranchPullRequest } from '../../../../shared/git/pull-request'
import { test, vi } from 'vitest'

import { terminalsDouble } from '../../studio/terminals.double'

vi.mock('../../studio/terminals', () => import('../../studio/terminals.double'))

test('PullRequestMark', async () => {
  // The pull request mark, in the one module both surfaces draw it from: the
  // sidebar's line and the conversation peek's head.
  //
  // Two halves here. The WORDS are pure functions and are asserted directly,
  // because a tooltip is portalled on hover and never appears in the markup the
  // sidebar and card suites render. The MENU is asserted in a real DOM, because
  // grouping, order, and "choosing a row does not re-point the primary" are
  // behaviour rather than copy.

  const dom = new JSDOM('<!doctype html><html><body></body></html>', {
    url: 'http://localhost',
    pretendToBeVisual: true,
  })

  const anyGlobal = globalThis as unknown as Record<string, unknown>
  anyGlobal.window = dom.window
  anyGlobal.document = dom.window.document
  anyGlobal.navigator = dom.window.navigator
  anyGlobal.HTMLElement = dom.window.HTMLElement
  anyGlobal.Node = dom.window.Node
  anyGlobal.IS_REACT_ACT_ENVIRONMENT = true
  // The kit's popover focuses its first row on the next frame (its surface is
  // invisible until measured), so the menu needs the jsdom window's own rAF on
  // the global the bundle reads.
  anyGlobal.requestAnimationFrame = dom.window.requestAnimationFrame.bind(dom.window)
  anyGlobal.cancelAnimationFrame = dom.window.cancelAnimationFrame.bind(dom.window)

  const opened: string[] = []
  const refreshed: string[] = []
  ;(dom.window as unknown as { api: unknown }).api = {
    openExternal: async (url: string) => {
      opened.push(url)
    },
  }
  terminalsDouble.refreshTerminalPullRequests = async (sessionId: string) => {
    refreshed.push(sessionId)
    return true
  }

  const NOW = 1_800_000_000_000
  const MINUTE = 60_000
  const HOUR = 60 * MINUTE
  const DAY = 24 * HOUR

  const pr = (over: Partial<BranchPullRequest> & { number: number }): BranchPullRequest => ({
    url: `https://github.com/acme/sprintengine/pull/${over.number}`,
    repoKey: 'github.com/acme/sprintengine',
    repoName: 'sprintengine',
    title: `Pull request ${over.number}`,
    state: 'open',
    isDraft: false,
    openedAt: NOW - HOUR,
    stateAt: NOW,
    ...over,
  })

  const failures: string[] = []
  function run(name: string, body: () => void | Promise<void>): Promise<void> {
    return Promise.resolve()
      .then(body)
      .then(() => {
        console.log(`ok - ${name}`)
      })
      .catch((error: unknown) => {
        failures.push(name)
        console.log(`not ok - ${name}`)
        console.log(`  ${(error as Error).stack ?? (error as Error).message}`)
      })
  }

  const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms))

  // A pull request number as the app writes it. Built rather than typed, because
  // the design-token guard reads a literal `#418` as an inline hex colour — which
  // in a file that is nothing but pull request numbers it never is.
  const num = (n: number): string => `#${n}`

  async function main(): Promise<void> {
    const React = await import('react')
    const { act } = React
    const { createRoot } = await import('react-dom/client')
    const mark = await import('./PullRequestMark')
    const {
      peekMarkCopy,
      pullRequestMenuGroups,
      refreshPullRequestsForLine,
      resetPullRequestRefreshes,
      shouldLookUpPullRequests,
      ProjectPullRequestMark,
      openPullRequestCount,
    } = mark

    const document = dom.window.document

    // ── the words ─────────────────────────────────────────────────────────────

    await run('an empty list has no copy at all — there is no “unknown” mark', () => {
      assert.equal(peekMarkCopy([], NOW), null)
      assert.deepEqual(pullRequestMenuGroups([], NOW), [])
    })

    await run('the peek tooltip leads with the pull request’s own title and says how old it is', () => {
      const copy = peekMarkCopy(
        [pr({ number: 418, title: 'Extensions icon carries its unread count', openedAt: NOW - 12 * MINUTE })],
        NOW,
      )
      assert.deepEqual(copy, {
        title: 'Extensions icon carries its unread count',
        lines: [`Pull request ${num(418)} · open · 12 minutes ago`, 'Open it on GitHub'],
        ariaLabel: 'Pull request 418, open: Extensions icon carries its unread count. Open it on GitHub',
      })
    })

    await run('a pull request the hooks captured says its number, not a blank line', () => {
      // What a hook capture wrote before marks came from branch lookups alone,
      // and what such a record still loads as: a URL, the number parsed out of
      // it, no title, and the moment of capture standing in for the moment it was
      // opened. It stays that way until GitHub answers — and for ever if `gh`
      // never can. Rendered naively that was a bold empty line over the identity
      // line, and "Pull request 418, open: . Open it on GitHub" out loud.
      const captured: BranchPullRequest = {
        url: 'https://github.com/acme/sprintengine/pull/418',
        repoKey: 'github.com/acme/sprintengine',
        repoName: 'sprintengine',
        number: 418,
        title: '',
        state: 'open',
        isDraft: false,
        openedAt: NOW,
        stateAt: NOW,
        openedByWorkspaceId: 'ws-1',
      }
      const copy = peekMarkCopy([captured], NOW)
      const state = pullRequestStateLabel(captured)
      assert.equal(copy?.title, `Pull request ${num(418)}`, 'the identity leads, since nothing else can')
      assert.deepEqual(
        copy?.lines,
        [`${state} · now`, 'Open it on GitHub'],
        'and it is not repeated underneath: the line under it says only what is left to say',
      )
      assert.equal(
        copy?.ariaLabel,
        `Pull request 418, ${state}. Open it on GitHub`,
        'spoken, the colon clause goes with the title it introduced',
      )
      const [group] = pullRequestMenuGroups([captured, pr({ number: 411, state: 'merged' })], NOW)
      assert.equal(group?.rows[0]?.title, '', 'the menu row is the number alone')
      assert.equal(group?.rows[0]?.ariaLabel, `Pull request 418, ${state}. Open it on GitHub`)
      // An hour later, still untitled, the age has something to say and joins the
      // state on the line under the identity.
      const older = peekMarkCopy([{ ...captured, openedAt: NOW - HOUR }], NOW)
      assert.equal(older?.title, `Pull request ${num(418)}`)
      assert.deepEqual(older?.lines, [`${state} · 1 hour ago`, 'Open it on GitHub'])
    })

    await run('the moment GitHub answers with a title, the title leads again', () => {
      const copy = peekMarkCopy([pr({ number: 418, title: 'Gate OSC 52 writes', openedAt: NOW - 12 * MINUTE })], NOW)
      assert.equal(copy?.title, 'Gate OSC 52 writes')
      assert.ok(copy?.lines[0]?.startsWith(`Pull request ${num(418)} · `), 'the identity moves back down')
      assert.match(copy?.ariaLabel ?? '', /: Gate OSC 52 writes\. Open it on GitHub$/)
    })

    await run('the menu groups by state, newest first inside each, and omits the empty groups', () => {
      const groups = pullRequestMenuGroups(
        [
          pr({ number: 409, openedAt: NOW - DAY, title: 'Gate OSC 52 writes' }),
          pr({ number: 406, openedAt: NOW - DAY - HOUR }),
          pr({ number: 402, state: 'closed', openedAt: NOW - 2 * DAY }),
          pr({ number: 401, state: 'merged', openedAt: NOW - 2 * DAY - HOUR }),
          pr({ number: 398, state: 'merged', openedAt: NOW - 3 * DAY }),
        ],
        NOW,
      )
      assert.deepEqual(
        groups.map((group) => group.label),
        ['Open · 2', 'Merged · 2', 'Closed · 1'],
      )
      assert.deepEqual(
        groups[0]?.rows.map((row) => row.number),
        [num(409), num(406)],
      )
      assert.deepEqual(
        groups[1]?.rows.map((row) => row.number),
        [num(401), num(398)],
      )
      assert.equal(groups[0]?.rows[0]?.age, '1d', 'the age rides the hint slot, terse')
      assert.equal(groups[0]?.rows[0]?.ariaLabel, 'Pull request 409, open: Gate OSC 52 writes. Open it on GitHub')
      const noneClosed = pullRequestMenuGroups([pr({ number: 1 })], NOW)
      assert.deepEqual(
        noneClosed.map((group) => group.id),
        ['open'],
        'no heading over nothing',
      )
    })

    await run('an agent line with a branch is worth a lookup — mark or no mark', () => {
      const line = { kind: 'agent' as const, branch: 'agent/osc52-gate' }
      assert.equal(shouldLookUpPullRequests(line), true)
      assert.equal(shouldLookUpPullRequests({ ...line, branch: null }), false, 'nothing to ask about')
      assert.equal(shouldLookUpPullRequests({ ...line, kind: 'shell' }), false, 'no conversation')
      assert.equal(shouldLookUpPullRequests({ ...line, kind: 'remote' }), false, 'another machine’s disk')
    })

    await run('a mousemove storm is one ask, and the minute after it is none', () => {
      resetPullRequestRefreshes()
      refreshed.length = 0
      const t0 = NOW
      for (let i = 0; i < 50; i += 1) refreshPullRequestsForLine('session-1', 'agent/x', t0 + i)
      assert.deepEqual(refreshed, ['session-1'], 'fifty pointer events, one call')
      refreshPullRequestsForLine('session-1', 'agent/x', t0 + 59_999)
      assert.deepEqual(refreshed, ['session-1'], 'still inside the window')
    })

    await run('a hover a minute later asks again — the reading may have gone stale', () => {
      resetPullRequestRefreshes()
      refreshed.length = 0
      refreshPullRequestsForLine('session-1', 'agent/x', NOW)
      refreshPullRequestsForLine('session-1', 'agent/x', NOW + 60_000)
      assert.deepEqual(refreshed, ['session-1', 'session-1'])
    })

    await run('the branch changing asks again at once, without waiting out the window', () => {
      // The bug this is the fix for: a line's branch is filled from the launch
      // intent, and main only acts once the OBSERVED checkout resolves. Keyed on
      // the session alone, the first hover of a chat's life spent the app's only
      // ask on a question main could not answer yet.
      resetPullRequestRefreshes()
      refreshed.length = 0
      refreshPullRequestsForLine('session-1', null, NOW)
      refreshPullRequestsForLine('session-1', 'agent/osc52-gate', NOW + 1)
      refreshPullRequestsForLine('session-1', 'agent/osc52-gate', NOW + 2)
      assert.deepEqual(refreshed, ['session-1', 'session-1'], 'the new branch asks; the repeat does not')
    })

    await run('two conversations are two asks', () => {
      resetPullRequestRefreshes()
      refreshed.length = 0
      refreshPullRequestsForLine('session-1', 'agent/x', NOW)
      refreshPullRequestsForLine('session-2', 'agent/x', NOW)
      assert.deepEqual(refreshed, ['session-1', 'session-2'])
    })

    await run('an ask main did not take does not spend the minute', async () => {
      // Forward-compatible with main answering whether it acted on the ask (it
      // holds one back while the observed checkout is unresolved). A refusal, and
      // a call that reached nobody at all, are both re-asked on the next hover.
      resetPullRequestRefreshes()
      refreshed.length = 0
      const settled = terminalsDouble.refreshTerminalPullRequests
      terminalsDouble.refreshTerminalPullRequests = async (sessionId: string) => {
        refreshed.push(sessionId)
        return false
      }
      refreshPullRequestsForLine('session-1', 'agent/x', NOW)
      await sleep(0)
      refreshPullRequestsForLine('session-1', 'agent/x', NOW + 1)
      await sleep(0)
      assert.deepEqual(refreshed, ['session-1', 'session-1'], 'a refusal is not an ask')
      terminalsDouble.refreshTerminalPullRequests = async (sessionId: string) => {
        refreshed.push(sessionId)
        throw new Error('the server is restarting')
      }
      refreshed.length = 0
      resetPullRequestRefreshes()
      refreshPullRequestsForLine('session-2', 'agent/x', NOW)
      await sleep(0)
      refreshPullRequestsForLine('session-2', 'agent/x', NOW + 1)
      await sleep(0)
      assert.deepEqual(refreshed, ['session-2', 'session-2'], 'a call that reached nobody is re-asked')
      terminalsDouble.refreshTerminalPullRequests = settled
    })

    // ── the menu ──────────────────────────────────────────────────────────────

    function mount(node: React.ReactNode): { host: Element; unmount: () => void } {
      const host = document.createElement('div')
      document.body.appendChild(host)
      const root = createRoot(host)
      act(() => {
        root.render(node)
      })
      return {
        host,
        unmount: () => {
          act(() => root.unmount())
          host.remove()
        },
      }
    }

    await run('opening an agent tab’s card asks about that conversation, through the same helper', async () => {
      // The peek's OTHER anchor (epic decision 8a). A tab whose sidebar line is
      // scrolled out of view is never hovered there, so before this its marks
      // only arrived on the next window focus. It asks through the SAME helper,
      // so the two anchors share one coalescing window rather than each having
      // one of their own.
      const { AgentTabIdentityPopover } = await import('./AgentTabIdentityPopover')
      resetPullRequestRefreshes()
      refreshed.length = 0
      const identity = {
        name: 'planner-agent',
        status: { kind: 'working' as const, label: 'Working' },
        agent: {
          sessionId: 'a21ac8e7-548f-6f89',
          cli: 'claude-code',
          model: 'claude-opus-4-8',
          fileChanges: [],
          pullRequests: [],
          activeSubagents: 0,
          contextUsage: null,
        },
      }
      const view = mount(
        React.createElement(AgentTabIdentityPopover, {
          identity,
          lookupBranch: 'agent/osc52-gate',
          children: React.createElement('span', null, 'planner-agent'),
        }),
      )
      assert.deepEqual(refreshed, [], 'a tab nobody has looked at asks nothing')
      await act(async () => {
        view.host.firstElementChild!.dispatchEvent(new dom.window.FocusEvent('focusin', { bubbles: true }))
        await sleep(0)
      })
      assert.deepEqual(refreshed, ['a21ac8e7-548f-6f89'], 'the card opening is the ask')
      view.unmount()
    })

    // ── the project's summary ────────────────────────────────────────────────
    //
    // A different question from a row's mark, and the difference is the point: a
    // conversation's mark is its RECORD and keeps a merged pull request; the
    // project's is a to-do and counts only what is still open.

    await run('a project counts only what is still open', () => {
      assert.equal(
        openPullRequestCount([
          pr({ number: 93, state: 'open' }),
          pr({ number: 91, state: 'merged' }),
          pr({ number: 88, state: 'closed' }),
          pr({ number: 95, state: 'open' }),
        ]),
        2,
        'merged and closed have nothing left to do — counting them grows a number that means less every week',
      )
      assert.equal(openPullRequestCount([]), 0)
      assert.equal(openPullRequestCount([pr({ number: 91, state: 'merged' })]), 0)
      assert.equal(
        openPullRequestCount(
          [pr({ number: 93, state: 'open' })],
          [pr({ number: 93, state: 'open' }), pr({ number: 95 })],
        ),
        2,
        'two chats wearing one pull request are one thing to do',
      )
    })

    await run('a project with nothing open draws nothing at all', () => {
      const host = document.createElement('div')
      document.body.append(host)
      const root = createRoot(host)
      act(() => root.render(<ProjectPullRequestMark openCount={0} projectName="croissant" />))
      assert.equal(
        host.textContent,
        '',
        'no “none here” state — a project with no pull requests looks like a project in a tree with no GitHub',
      )
      act(() => root.unmount())
      host.remove()
    })

    await run('a project says how many, and names itself for a reader who cannot hover', () => {
      const host = document.createElement('div')
      document.body.append(host)
      const root = createRoot(host)
      act(() => root.render(<ProjectPullRequestMark openCount={2} projectName="croissant" />))
      assert.match(host.textContent ?? '', /2/, 'the count is the number, not one glyph per pull request')
      const named = host.querySelector('[role="img"]')
      assert.equal(
        named?.getAttribute('aria-label'),
        'croissant, 2 pull requests open',
        'the project is named in the spoken label — a bare 2 beside a folder says nothing',
      )
      act(() => root.render(<ProjectPullRequestMark openCount={1} projectName="croissant" />))
      assert.match(
        host.querySelector('[role="img"]')?.getAttribute('aria-label') ?? '',
        /1 pull request open/,
        'and it counts in singular when there is one',
      )
      act(() => root.unmount())
      host.remove()
    })

    await run('the project mark is not a control — a count of three has nothing single to open', () => {
      const host = document.createElement('div')
      document.body.append(host)
      const root = createRoot(host)
      act(() => root.render(<ProjectPullRequestMark openCount={3} projectName="sprintengine" />))
      assert.equal(host.querySelector('button'), null, "a button here would steal the folder header's own click")
      act(() => root.unmount())
      host.remove()
    })

    if (failures.length > 0) {
      console.error(`\n${failures.length} failing: ${failures.join(', ')}`)
      process.exitCode = 1
    }
  }

  const suiteRun = main()

  await suiteRun
})
