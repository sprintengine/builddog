import { expect, test } from 'vitest'

import { holdsEveryWord, searchSnippet } from './text-search'

// How long matching takes, against the simplest text there is: chat search does
// it for hundreds of messages on the loop that also streams chats.

/** The best of a few runs over many messages of the same text, in ms. */
function matching(text: string, typed: string): number {
  let best = Infinity
  for (let run = 0; run < 7; run++) {
    const began = performance.now()
    for (let index = 0; index < 100; index++) {
      if (!holdsEveryWord(text, typed) || !searchSnippet(text, typed)) throw new Error(`"${typed}" was not found`)
    }
    best = Math.min(best, performance.now() - began)
  }
  return best
}

test('line breaks, curly quotes and other scripts do not make a long message slow to match', () => {
  const plain = matching('The login page works. Then it fails. '.repeat(270), 'login page')
  // About 2, 5 and 15 times as long as the plain text, and 12, 17 and 60 when each letter was folded by itself.
  expect(matching('The login page works.\nThen it fails. '.repeat(270), 'login page') / plain).toBeLessThan(7)
  expect(matching('It’s the login page — and it fails. '.repeat(280), 'login page') / plain).toBeLessThan(12)
  expect(matching('Это мой чай, пойдём ещё раз. '.repeat(340), 'мой чай') / plain).toBeLessThan(35)
})
