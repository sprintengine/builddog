import assert from 'node:assert/strict'
import { test } from 'vitest'

import { cloneParentFor, cloneProgressShare, describeCloneProgress, resolveCloneSource } from './githubClone'

test('a blank draft is nothing chosen yet, not an error', () => {
  const blank = resolveCloneSource('   ')
  assert.equal(blank.source, null)
  assert.equal(blank.error, null)
})

test('a pasted URL resolves to what the preview shows', () => {
  const pasted = resolveCloneSource('https://gitlab.acme.dev/platform/api/-/tree/develop')
  assert.equal(pasted.source?.repoName, 'api')
  assert.equal(pasted.source?.providerName, 'GitLab')
  assert.equal(pasted.source?.location, 'gitlab.acme.dev/platform/api')
  assert.equal(pasted.source?.branch, 'develop')
})

test('a draft that does not parse carries its error inline', () => {
  const invalid = resolveCloneSource('ftp://nope')
  assert.equal(invalid.source, null)
  assert.ok(invalid.error)
})

test('progress reads as one line of words, without the percent that the bar shows', () => {
  assert.equal(describeCloneProgress(null), 'Starting…')
  assert.equal(describeCloneProgress({ stage: 'connecting', detail: null }), 'Connecting')
  assert.equal(
    describeCloneProgress({ stage: 'receiving', detail: '12.30 MiB | 5.00 MiB/s' }),
    'Receiving objects · 12.30 MiB | 5.00 MiB/s',
  )
})

test('the bar fills once across the whole clone, not once for each stage of git', () => {
  assert.equal(cloneProgressShare(null), null)
  assert.equal(cloneProgressShare({ stage: 'connecting', percent: null }), null)
  assert.equal(cloneProgressShare({ stage: 'receiving', percent: 0 }), 3)
  assert.equal(cloneProgressShare({ stage: 'receiving', percent: 100 }), 88)
  assert.ok(
    cloneProgressShare({ stage: 'resolving', percent: 0 })! >=
      cloneProgressShare({ stage: 'receiving', percent: 100 })!,
  )
  assert.equal(cloneProgressShare({ stage: 'checkout', percent: 100 }), 100)
})

test('picking a folder already named for the clone clones into it, not into a folder inside it', () => {
  assert.equal(cloneParentFor('/Users/dev/code', 'widget'), '/Users/dev/code')
  assert.equal(cloneParentFor('/Users/dev/code/widget', 'widget'), '/Users/dev/code')
})
