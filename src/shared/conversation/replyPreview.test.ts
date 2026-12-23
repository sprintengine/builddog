import { test } from 'vitest'
import assert from 'node:assert/strict'
import { replyPreviewText } from './replyPreview'

test('a reply preview drops heading, quote, list and task markers', () => {
  assert.equal(
    replyPreviewText('# Done\n> Note: cache cleared\n- First\n2. Second\n- [x] Third'),
    'Done Note: cache cleared First Second Third',
  )
})

test('a reply preview keeps a link’s or an image’s text and drops its target', () => {
  assert.equal(
    replyPreviewText('See [the guide](https://example.com/guide), ![chart](a.png) and <https://example.com>.'),
    'See the guide, chart and https://example.com.',
  )
})

test('a reply preview keeps a code block’s code and drops its fences', () => {
  assert.equal(replyPreviewText('Run:\n```bash\nnpm test\n```\n---\nDone.'), 'Run: npm test Done.')
})

test('a reply preview keeps a table’s cells and drops its alignment row', () => {
  assert.equal(replyPreviewText('| File | Lines |\n| :--- | ---: |\n| a.ts | 12 |'), 'File · Lines a.ts · 12')
})

test('a reply preview drops markers whose partners were cut off with the rest of the reply', () => {
  assert.equal(
    replyPreviewText('The **fix is in [the handler](https://example.com/a-very-long'),
    'The fix is in the handler',
  )
})

test('a reply preview leaves snake_case, stray asterisks and escaped characters as the reader saw them', () => {
  assert.equal(
    replyPreviewText('Set max_retry_count to 2 * 3 \\*not emphasis\\*.'),
    'Set max_retry_count to 2 * 3 *not emphasis*.',
  )
})

test('strikethrough and underscore emphasis read as their words', () => {
  assert.equal(replyPreviewText('~~Old~~ plan: __new__ and _quick_.'), 'Old plan: new and quick.')
})
