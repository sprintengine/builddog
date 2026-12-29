import { expect, test } from 'vitest'

import { changeProjectNotes, PROJECT_NOTES_MAX_CHARS } from './project-notes'

const after = (notes: string, ...changes: Parameters<typeof changeProjectNotes>[1][]): string =>
  changes.reduce((text, change) => {
    const done = changeProjectNotes(text, change)
    if (!done.ok) throw new Error(done.message)
    return done.notes
  }, notes)

test('each kind of note has a heading, and a note is written once', () => {
  const notes = after(
    '',
    { kind: 'decision', text: 'Checkout uses Stripe.' },
    { kind: 'pitfall', text: 'Gift cards are\n taxed twice.' },
    { kind: 'decision', text: 'One page, no steps.' },
    { kind: 'decision', text: 'One page, no steps.' },
  )
  expect(notes).toBe(
    '## Decisions\n- Checkout uses Stripe.\n- One page, no steps.\n\n## Pitfalls\n- Gift cards are taxed twice.\n',
  )
})

test('a note is changed in its place, or taken away, and nothing else moves', () => {
  const byHand = 'My own line\n\n## Decisions\n\n* Use Stripe\n\nMore of mine\n'
  expect(after(byHand, { kind: 'decision', text: 'Use Adyen', replaces: 'Use Stripe' })).toBe(
    byHand.replace('* Use Stripe', '- Use Adyen'),
  )
  expect(after('## Decisions\n- a\n- b\n', { kind: 'decision', replaces: 'a' })).toBe('## Decisions\n- b\n')
})

test('a change that says nothing, names no note or does not fit is refused', () => {
  expect(changeProjectNotes('', { kind: 'decision', text: '  ' }).ok).toBe(false)
  expect(changeProjectNotes('- a', { kind: 'decision', text: 'b', replaces: 'c' }).ok).toBe(false)
  expect(changeProjectNotes('', { kind: 'decision', text: 'x'.repeat(500) }).ok).toBe(false)
  const full = `## Decisions\n- a\n- ${'x'.repeat(PROJECT_NOTES_MAX_CHARS)}\n`
  expect(changeProjectNotes(full, { kind: 'decision', text: 'one more' }).ok).toBe(false)
  // What makes the notes shorter is always taken.
  expect(changeProjectNotes(full, { kind: 'decision', replaces: 'a' }).ok).toBe(true)
})
