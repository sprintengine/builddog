/**
 * The name a notice opens with is left out of the row that already says whose
 * it is, including the name notices carried before the product was renamed,
 * which a chat's record still holds.
 */
import assert from 'node:assert/strict'
import { test } from 'vitest'
import { STUDIO_NOTICE_PREFIX, withoutStudioNoticePrefix } from './studio-notice'

test('a notice loses the name it opens with', () => {
  assert.equal(STUDIO_NOTICE_PREFIX, '[BuildDog]')
  assert.equal(
    withoutStudioNoticePrefix(`${STUDIO_NOTICE_PREFIX} Continue where you left off.`),
    'Continue where you left off.',
  )
  assert.equal(withoutStudioNoticePrefix(`  ${STUDIO_NOTICE_PREFIX}\nAgent audit finished.`), 'Agent audit finished.')
})

test('a notice recorded under an earlier name loses that name too', () => {
  assert.equal(
    withoutStudioNoticePrefix('[SprintEngine Studio] Continue where you left off.'),
    'Continue where you left off.',
  )
  assert.equal(withoutStudioNoticePrefix('[Code Dog] Continue where you left off.'), 'Continue where you left off.')
  assert.equal(withoutStudioNoticePrefix('[Build Dog] Continue where you left off.'), 'Continue where you left off.')
})

test('the name anywhere but the start, or another bracket, stays', () => {
  assert.equal(
    withoutStudioNoticePrefix(`It said ${STUDIO_NOTICE_PREFIX} first.`),
    `It said ${STUDIO_NOTICE_PREFIX} first.`,
  )
  assert.equal(withoutStudioNoticePrefix('[SprintEngine] hello'), '[SprintEngine] hello')
})
