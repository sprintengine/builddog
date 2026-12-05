import assert from 'node:assert/strict'
import { test } from 'vitest'

import type { PluginReadState, ScanResult, ScannedPlugin } from '../../../../../../../shared/skills'
import { sourceStatus, type SourceStatusInput } from './sourceStatus'

function linked(id: string, componentsKnown: boolean, readState: PluginReadState): ScannedPlugin {
  return {
    id,
    name: id,
    origin: { kind: 'linked', repo: `acme/${id}`, sha: 'abc', ref: '', path: '', url: '' },
    componentsKnown,
    readState,
  } as unknown as ScannedPlugin
}

function scanOf(counts: {
  read?: number
  offline?: number
  rateLimited?: number
  budget?: number
  unreadable?: number
  partial?: number
}): Pick<ScanResult, 'plugins' | 'bundled'> {
  const plugins: ScannedPlugin[] = []
  const add = (n: number | undefined, known: boolean, state: PluginReadState): void => {
    for (let i = 0; i < (n ?? 0); i += 1) plugins.push(linked(`p${plugins.length}`, known, state))
  }
  add(counts.read, true, { status: 'listed' })
  add(counts.offline, false, { status: 'pending', reason: 'offline' })
  add(counts.rateLimited, false, { status: 'pending', reason: 'rate-limited' })
  add(counts.budget, false, { status: 'pending', reason: 'budget' })
  add(counts.unreadable, false, { status: 'unreadable', message: 'gone' })
  add(counts.partial, false, { status: 'partial', unread: ['hooks/hooks.json'] })
  return { plugins }
}

const SYNCED = { text: 'Synced · 62 new skills', tone: 'info' as const }

function input(over: Partial<SourceStatusInput>): SourceStatusInput {
  return { outcome: null, scan: null, tokenConfigured: true, transport: 'git', gitInstalled: true, ...over }
}

test('a sync that read everything is one neutral line, not a warning', () => {
  const status = sourceStatus(input({ outcome: SYNCED, scan: scanOf({ read: 260 }) }))
  assert.deepEqual(status, { outcome: SYNCED, shortfall: null })
})

test('a source that read everything and was not just synced says nothing', () => {
  assert.equal(sourceStatus(input({ scan: scanOf({ read: 260 }) })), null)
})

test('the reported sync folds into one summary, with each cause behind it', () => {
  // 50 stopped by GitHub going quiet, 10 whose repositories cannot be read and
  // 4 read in part: the three facts the old stack of notices said one by one.
  const status = sourceStatus(
    input({ outcome: SYNCED, scan: scanOf({ read: 196, offline: 50, unreadable: 10, partial: 4 }) }),
  )
  assert.equal(status?.outcome, SYNCED, 'the outcome keeps its neutral tone')
  assert.equal(status?.shortfall?.summary, "64 of 260 plugins couldn't be read")
  assert.deepEqual(status?.shortfall?.details, [
    "50 weren't read because GitHub stopped responding.",
    "4 are missing some files, so they can't be installed yet. Trying again usually fixes this.",
    "10 can't be read from their repositories. Open one to see why.",
    'To read one plugin now, open it.',
  ])
  assert.equal(status?.shortfall?.action, 'retry', 'a dropped connection and a partial read are both retried by Sync')
})

test('no line uses a dash where a sentence should end', () => {
  const status = sourceStatus(
    input({
      tokenConfigured: false,
      transport: 'api',
      scan: scanOf({ read: 1, offline: 1, rateLimited: 1, budget: 1, unreadable: 1, partial: 1 }),
    }),
  )
  for (const line of [status?.shortfall?.summary ?? '', ...(status?.shortfall?.details ?? [])]) {
    assert.equal(/[—–]/.test(line), false, line)
  }
})

test('plugins a pass has not reached yet are counted as progress, not failure', () => {
  const status = sourceStatus(input({ transport: 'git', scan: scanOf({ read: 20, budget: 218 }) }))
  assert.equal(status?.shortfall?.summary, '20 of 238 plugins read so far')
  assert.deepEqual(status?.shortfall?.details, ['218 are left for the next sync.', 'To read one plugin now, open it.'])
  assert.equal(status?.shortfall?.action, 'retry')
})

test('without a token on the API path, the token is the action', () => {
  const status = sourceStatus(
    input({ tokenConfigured: false, transport: 'api', scan: scanOf({ read: 20, budget: 218 }) }),
  )
  assert.equal(status?.shortfall?.action, 'github-settings')
  assert.equal(
    status?.shortfall?.details[0],
    '218 are left for later syncs. Without a GitHub token, each sync reads about 20 repositories.',
  )
})

test('over git, the token is never named', () => {
  const status = sourceStatus(
    input({ tokenConfigured: false, transport: 'git', scan: scanOf({ read: 20, budget: 218 }) }),
  )
  assert.equal(status?.shortfall?.action, 'retry')
  assert.equal(
    status?.shortfall?.details.some((line) => line.includes('token')),
    false,
  )
})

test('on the API path with no git, git is the advice and no setting is offered', () => {
  const status = sourceStatus(
    input({ tokenConfigured: false, transport: 'api', gitInstalled: false, scan: scanOf({ read: 20, budget: 5 }) }),
  )
  assert.equal(
    status?.shortfall?.details[0],
    '5 are left for later syncs. With git installed, one sync reads them all.',
  )
  assert.equal(status?.shortfall?.action, 'retry', 'Sync still reads the next batch')
})

test('a spent rate limit offers no button that cannot help this minute', () => {
  const withToken = sourceStatus(input({ transport: 'api', scan: scanOf({ read: 1, rateLimited: 10 }) }))
  assert.equal(withToken?.shortfall?.summary, "10 of 11 plugins couldn't be read")
  assert.equal(
    withToken?.shortfall?.details[0],
    "10 weren't read because GitHub's rate limit ran out. Sync again once it resets.",
  )
  assert.equal(withToken?.shortfall?.action, null)
  const withoutToken = sourceStatus(
    input({ tokenConfigured: false, transport: 'api', scan: scanOf({ read: 1, rateLimited: 10 }) }),
  )
  assert.equal(withoutToken?.shortfall?.action, 'github-settings', 'a token raises the limit')
})

test('repositories that are gone are said, and no retry is offered for them alone', () => {
  const status = sourceStatus(input({ scan: scanOf({ read: 3, unreadable: 1 }) }))
  assert.deepEqual(status?.shortfall?.details, ["1 can't be read from its repository. Open it to see why."])
  assert.equal(status?.shortfall?.action, null)
})

test('one partly read plugin is said in the singular', () => {
  const status = sourceStatus(input({ scan: scanOf({ read: 3, partial: 1 }) }))
  assert.deepEqual(status?.shortfall?.details, [
    "1 is missing some files, so it can't be installed yet. Trying again usually fixes this.",
  ])
})

test("a listing that is the build's own copy says so, and never names a cause it does not know", () => {
  // The fallback also fires on an anonymous rate limit with the network fine,
  // so the line says the repository could not be read, not that the network is
  // down (studio-marketplace ruling, 2026-09-06).
  const status = sourceStatus(input({ scan: { bundled: true } }))
  assert.equal(status?.shortfall?.summary, 'Showing the copy bundled with this app')
  assert.deepEqual(status?.shortfall?.details, ["The repository couldn't be read, so this list may be out of date."])
  assert.equal(/network/.test(status?.shortfall?.details.join(' ') ?? ''), false)
  assert.equal(status?.shortfall?.action, 'retry')
  assert.equal(sourceStatus(input({ scan: { bundled: false } })), null, 'a read of the repository is the ordinary case')
  assert.equal(sourceStatus(input({ scan: {} })), null, 'and so is a scan cached before the flag existed')
})

test('the shortfall waits for the token answer rather than guessing it', () => {
  const status = sourceStatus(input({ tokenConfigured: null, outcome: SYNCED, scan: scanOf({ read: 1, budget: 5 }) }))
  assert.deepEqual(status, { outcome: SYNCED, shortfall: null })
})
