// @vitest-environment jsdom
import { expect, test } from 'vitest'

import { MAX_ATTACHED_FILE_READ_BYTES } from '../../../shared/attached-files'
import { holdTabFile, isHeldTabFile, readHeldTabFile } from './heldTabFiles'

test('a file that the tab holds is read by the name it was given, whatever its own name or kind', async () => {
  const path = holdTabFile(new File(['hello'], 'notes/plan.md'))
  expect(isHeldTabFile(path)).toBe(true)
  expect(isHeldTabFile('/Users/dev/plan.md')).toBe(false)
  expect(await readHeldTabFile(path)).toEqual({ ok: true, name: 'notes_plan.md', dataBase64: 'aGVsbG8=' })
  const empty = holdTabFile(new File([], 'empty.log'))
  expect(await readHeldTabFile(empty)).toEqual({ ok: true, name: 'empty.log', dataBase64: '' })
})

test('one that is too large, or that this tab no longer holds, is refused in words', async () => {
  const large = new File(['x'], 'film.mov')
  Object.defineProperty(large, 'size', { value: MAX_ATTACHED_FILE_READ_BYTES + 1 })
  expect(await readHeldTabFile(holdTabFile(large))).toMatchObject({ ok: false })
  expect(await readHeldTabFile('tab-file:/before-the-reload/brief.pdf')).toEqual({
    ok: false,
    message: 'This tab can’t read brief.pdf any more. Remove it, then attach it again.',
  })
})
