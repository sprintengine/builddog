// The testing kit's fakes keep numbers and lists that BuildDog keeps too. Each
// test here ties a fake's copy to the host's own, so a change on the host
// fails this gate instead of leaving the fake to pass tests that BuildDog
// would refuse.

import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { test } from 'vitest'

import {
  CLAUDE_AGENT_REASONING_EFFORTS,
  CODEX_CHAT_REASONING_EFFORTS,
} from '../../../src/main/providers/provider-reasoning-efforts'
import { copy } from '../../../src/shared/copy'
import {
  EXTENSION_READ_WINDOW_MS,
  EXTENSION_READS_PER_WINDOW,
  HOVER_REFRESH_STALE_MS,
  MAX_HOLD_COUNT_PER_HOLDER,
  MAX_HOLDS_PER_HOLDER,
  MAX_QUEUED_EXTENSION_READS,
  UNREADABLE_HOLD_MS,
} from '../../../src/server/pull-requests/pull-request-record'
import { getPullRequestService } from '../src/pull-requests.js'
import { createFakeMainHost, FAKE_EFFORT_LEVELS, FAKE_PULL_REQUEST_LIMITS } from '../src/testing.js'

const PLUGINS = join(__dirname, '../../../resources/plugins')

/** The effort levels that a CLI's manifest declares, as its picker offers them. */
function declaredLevels(cli: string): string[] {
  const manifest = JSON.parse(readFileSync(join(PLUGINS, cli, 'plugin.json'), 'utf8')) as {
    reasoningSelection?: { levels: Array<{ id: string }> }
  }
  return manifest.reasoningSelection?.levels.map((level) => level.id) ?? []
}

test('the fake’s effort levels are the ones that each CLI declares and its chat provider runs', () => {
  const providers: Record<keyof typeof FAKE_EFFORT_LEVELS, readonly string[]> = {
    'claude-code': CLAUDE_AGENT_REASONING_EFFORTS,
    codex: CODEX_CHAT_REASONING_EFFORTS,
  }
  for (const cli of Object.keys(FAKE_EFFORT_LEVELS) as Array<keyof typeof FAKE_EFFORT_LEVELS>) {
    const declared = declaredLevels(cli)
    assert.ok(declared.length > 0, `${cli}'s manifest declares effort levels`)
    const runs = declared.filter((level) => providers[cli].includes(level))
    assert.deepEqual(FAKE_EFFORT_LEVELS[cli], runs, `${cli}: the fake takes what BuildDog takes for a chat`)
  }
})

test('the fake pull request service keeps the host’s limits and says the host’s words', async () => {
  assert.deepEqual(FAKE_PULL_REQUEST_LIMITS, {
    readsPerWindow: EXTENSION_READS_PER_WINDOW,
    readWindowMs: EXTENSION_READ_WINDOW_MS,
    queuedReads: MAX_QUEUED_EXTENSION_READS,
    staleAfterMs: HOVER_REFRESH_STALE_MS,
    unreadableForMs: UNREADABLE_HOLD_MS,
    pullRequestsWatched: MAX_HOLDS_PER_HOLDER,
    watches: MAX_HOLD_COUNT_PER_HOLDER,
  })

  // A read past the budget is refused in the host's own words.
  const fake = createFakeMainHost({ moduleId: 'board', permissions: ['pull-requests:read'] })
  const pullRequests = getPullRequestService(fake.host)
  let refusal: unknown = null
  for (let index = 1; index <= EXTENSION_READS_PER_WINDOW + 1; index += 1) {
    const url = `https://github.com/acme/app/pull/${index}`
    fake.services.pullRequests.set({ url })
    const read = await pullRequests.get({ url })
    if (!read.ok) refusal = read
  }
  assert.deepEqual(refusal, {
    ok: false,
    code: 'limit_reached',
    message: copy.server.pullRequests.readBudgetSpent,
  })
})
