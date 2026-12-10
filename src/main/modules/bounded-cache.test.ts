import assert from 'node:assert/strict'

import { test } from 'vitest'

import { createBoundedCache } from './bounded-cache'

test('the cache forgets its oldest entries past its bound, counts what it holds, and keeps nothing larger than the bound', () => {
  const cache = createBoundedCache<string>({ maxEntries: 3, maxWeight: 10, sizeOf: (text) => text.length })
  cache.set('a', 'aaaa')
  cache.set('b', 'bbbb')
  assert.equal(cache.get('a'), 'aaaa', 'used again, so b is now the oldest')
  cache.set('c', 'ccc')
  assert.deepEqual([cache.get('b'), cache.size, cache.weight], [undefined, 2, 7], 'b went to stay within 10')
  cache.set('d', 'd')
  cache.set('e', 'e')
  assert.deepEqual([cache.get('a'), cache.size, cache.weight], [undefined, 3, 5], 'a went to stay within 3 entries')
  cache.set('f', 'f'.repeat(11))
  assert.deepEqual([cache.get('f'), cache.size, cache.weight], [undefined, 3, 5], 'too large to keep at all')
  cache.set('c', 'cccccc')
  assert.deepEqual([cache.get('c'), cache.weight], ['cccccc', 8], 'a key set again counts once')
})
