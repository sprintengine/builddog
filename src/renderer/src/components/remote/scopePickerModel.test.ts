import assert from 'node:assert/strict'

import { TAILNET_SCOPES, type TailnetScope } from '../../../../shared/tailnet'
import {
  GRANT_SCOPES,
  READ_ONLY_SCOPES,
  SCOPE_ROWS,
  accessInWords,
  clientAccessInWords,
  grantWidens,
  STANDARD_SCOPES,
  conversationGapNote,
  missingScopes,
  presetFor,
  scopesForPreset,
  toggleScope,
} from './scopePickerModel'
import { test } from 'vitest'

test('scopePickerModel', async () => {
  // The permission picker's rules, tested where they live.
  //
  // The acceptance criterion these exist for: the conversation scopes are
  // offered by name on every pairing path, Standard includes both, and Read only
  // includes the half that makes a remote conversation visible.

  let failures = 0

  function check(name: string, run: () => void): void {
    try {
      run()
      console.log(`ok - ${name}`)
    } catch (error) {
      failures++
      console.error(`not ok - ${name}`)
      console.error(error)
    }
  }

  check('one row per scope, in vocabulary order', () => {
    assert.deepEqual(
      SCOPE_ROWS.map((row) => row.scope),
      [...TAILNET_SCOPES],
    )
    for (const row of SCOPE_ROWS) {
      assert.ok(row.title.length > 0, `${row.scope} has a title`)
      assert.ok(row.description.endsWith('.'), `${row.scope}'s description is a sentence`)
    }
  })

  check('each row names only what its scope grants', () => {
    const row = (scope: TailnetScope) => SCOPE_ROWS.find((candidate) => candidate.scope === scope)!
    // Chats belong to the conversation scopes alone: a workspace row that
    // mentioned them would read as granting `conversation:read`.
    for (const scope of TAILNET_SCOPES.filter((candidate) => !candidate.startsWith('conversation:')))
      assert.doesNotMatch(`${row(scope).title} ${row(scope).description}`, /chat|conversation/iu, scope)
    assert.equal(row('conversation:read').title, 'View conversations')
    assert.match(row('conversation:read').description, /chat transcripts/u)
    assert.equal(row('conversation:operate').title, 'Operate conversations')
    // The owner's own device: it leads with what is given, and says the pairing controls are not.
    assert.equal(row('machine:operate').title, 'Operate this machine')
    assert.match(row('machine:operate').description, /^Run commands and change files, just as you can on this machine/u)
    assert.match(row('machine:operate').description, /can’t manage pairing/u)
    assert.equal(SCOPE_ROWS.length, 5)
  })

  check('read only is every :read', () => {
    assert.deepEqual([...READ_ONLY_SCOPES], ['workspace:read', 'conversation:read'])
  })

  check('standard is every scope, conversation:operate and machine:operate included', () => {
    // Owner ruling 2026-09-10: a default that quietly withheld a scope is what
    // hid remote chats. A machine paired the standard way is the owner's own.
    assert.deepEqual([...STANDARD_SCOPES], [...TAILNET_SCOPES])
    assert.ok(STANDARD_SCOPES.includes('conversation:operate'))
    assert.ok(STANDARD_SCOPES.includes('machine:operate'))
    assert.ok(!READ_ONLY_SCOPES.includes('machine:operate'))
  })

  check('the one-click Grant widens to every family, never to the owner’s own machine', () => {
    assert.ok(!GRANT_SCOPES.includes('machine:operate'))
    assert.deepEqual(
      [...GRANT_SCOPES],
      TAILNET_SCOPES.filter((scope) => scope !== 'machine:operate'),
    )
    assert.equal(grantWidens(READ_ONLY_SCOPES), true)
    // Only machine:operate missing: Grant has nothing to give.
    assert.equal(grantWidens(GRANT_SCOPES), false)
    assert.equal(grantWidens(STANDARD_SCOPES), false)
  })

  check('presetFor names a set, whatever order it arrived in', () => {
    assert.equal(presetFor(scopesForPreset('standard')), 'standard')
    assert.equal(presetFor(scopesForPreset('read-only')), 'read-only')
    const shuffled: TailnetScope[] = ['conversation:read', 'workspace:read']
    assert.equal(presetFor(shuffled), 'read-only')
  })

  check('a hand-picked set is neither preset', () => {
    assert.equal(presetFor(['workspace:read']), null)
    // Read only plus one operate scope: a superset of one preset and a subset of
    // the other, which is exactly the case a length comparison gets wrong.
    assert.equal(presetFor([...READ_ONLY_SCOPES, 'workspace:operate']), null)
    assert.equal(presetFor([]), null)
  })

  check('toggling keeps vocabulary order and is idempotent', () => {
    assert.deepEqual(toggleScope(['conversation:operate'], 'workspace:read', true), [
      'workspace:read',
      'conversation:operate',
    ])
    assert.deepEqual(toggleScope(['workspace:read'], 'workspace:read', true), ['workspace:read'])
    assert.deepEqual(toggleScope(['workspace:read'], 'workspace:read', false), [])
    assert.deepEqual(toggleScope([], 'workspace:read', false), [])
  })

  check('missingScopes is the complement, in vocabulary order', () => {
    assert.deepEqual(missingScopes(READ_ONLY_SCOPES), ['workspace:operate', 'conversation:operate', 'machine:operate'])
    assert.deepEqual(missingScopes(STANDARD_SCOPES), [])
  })

  check('machine:operate alone is said as what it carries, which is all but who has access', () => {
    // What another of the owner's machines introduces holds it and nothing else.
    const alone: TailnetScope[] = ['machine:operate']
    assert.equal(accessInWords(alone), accessInWords(STANDARD_SCOPES))
    assert.match(accessInWords(alone), /^Can do everything here that you can, except manage who has access$/u)
    assert.deepEqual(missingScopes(alone), [])
    assert.equal(grantWidens(alone), false)
    assert.equal(conversationGapNote(alone), null)
  })

  check('a guest is said to do what its scopes carry, and nothing they do not', () => {
    assert.equal(
      accessInWords(READ_ONLY_SCOPES),
      'Can read your chats and extensions, and see your projects and scheduled agents',
    )
    // Files on this disk are machine:operate's alone.
    for (const scope of GRANT_SCOPES) assert.doesNotMatch(accessInWords([scope]), /file|command/u, scope)
    assert.equal(accessInWords([]), 'Can’t do anything yet')
  })

  check('an MCP client is said to do what the tools it is served do', () => {
    // No tool reads a chat to a client that may read chats.
    assert.equal(clientAccessInWords(['conversation:read']), 'Can see your chats’ pull requests')
    assert.match(clientAccessInWords(['conversation:operate']), /start and move chats/u)
    assert.match(clientAccessInWords(['machine:operate']), /run commands .* can’t manage who has access/u)
    assert.equal(clientAccessInWords([]), 'Can’t do anything yet')
  })

  check('the conversation note says what the missing conversation scope costs', () => {
    assert.equal(conversationGapNote(STANDARD_SCOPES), null)
    // Operating a chat is the whole grant; it alone leaves nothing out.
    assert.equal(conversationGapNote(['conversation:operate']), null)
    assert.equal(conversationGapNote(READ_ONLY_SCOPES), 'It can read chats here but not send to them.')
    const blind = "It can't see chats here."
    assert.equal(conversationGapNote(['workspace:read', 'workspace:operate']), blind)
    assert.equal(conversationGapNote([]), blind)
  })

  if (failures > 0) {
    console.error(`${failures} check(s) failed`)
    process.exit(1)
  }
  console.log('scopePickerModel.test.ts: ok')
})
