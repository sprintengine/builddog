import { expect, test } from 'vitest'

import { acpErrorText, withoutValues } from './acp-failures'

test('a value is taken out whole, also where it is part of another or was cut in two at the start', () => {
  expect(withoutValues('key abc-123, then abc', ['abc', 'abc-123', ' '])).toBe('key •••, then •••')
  // Typed with a line break after it, and printed without.
  expect(withoutValues('key sesame-1234.', ['sesame-1234\n'])).toBe('key •••.')
  expect(withoutValues('me-1234 was refused', ['sesame-1234'], true)).toBe('••• was refused')
  expect(withoutValues('sesame-1234 was refused', ['sesame-1234'], true)).toBe('••• was refused')
  // Only the end of a longer text can start with half of one.
  expect(withoutValues('4 tries failed', ['sesame-1234'])).toBe('4 tries failed')
})

test('a value that holds JSON is taken out where a program prints it inside JSON', () => {
  const value = '{"key":"sesame-1234"}'
  expect(withoutValues(`bad credentials: ${JSON.stringify({ token: value })}`, [value])).toBe(
    'bad credentials: {"token":"•••"}',
  )
})

test('a value is out of an error before a long reason is shortened', () => {
  const error = Object.assign(new Error('Internal error'), { data: `${'x'.repeat(494)}sesame-1234 refused` })
  const said = acpErrorText(error, (text) => withoutValues(text, ['sesame-1234']))
  expect(said).not.toMatch(/ses/)
  expect(said).toMatch(/•••/)
})
