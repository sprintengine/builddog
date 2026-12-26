import { expect, test } from 'vitest'

import {
  everyWordIn,
  firstMatches,
  foldForSearch,
  holdsEveryWord,
  readSearch,
  searchRanges,
  searchSnippet,
} from './text-search'

const marked = (text: string, typed: string) =>
  searchRanges(text, typed).map(({ start, end }) => text.slice(start, end))

test('words are found in any order, and every one of them has to be there', () => {
  expect(holdsEveryWord('Fix the login page', 'login fix')).toBe(true)
  expect(holdsEveryWord('Fix the login page', '  LOGIN   Pag ')).toBe(true)
  expect(holdsEveryWord('Fix the login page', 'login logout')).toBe(false)
  expect(everyWordIn(['Fix the page', null, '/work/login'], 'login fix')).toBe(true)
  expect(holdsEveryWord('anything', '   ')).toBe(true)
})

test('double quotes keep a phrase, closed or still being typed, straight or curly', () => {
  for (const typed of ['"login page"', '"login pa', '“login page”']) {
    expect(holdsEveryWord('Fix the login page', typed)).toBe(true)
    expect(holdsEveryWord('A page to login', typed)).toBe(false)
  }
  expect(readSearch('fix "login page" fix')).toEqual({ phrase: 'fix login page fix', words: ['fix', 'login page'] })
  // A quote inside a word is a character, and one alone asks for nothing yet.
  expect(readSearch('5" screen').words).toEqual(['5"', 'screen'])
  expect(readSearch('"').words).toEqual([])
})

test('accents and apostrophes do not matter, either way round', () => {
  for (const [text, typed] of [
    ['Café', 'cafe'],
    ['Cafe\u0301', 'cafe'],
    ['Cafe', 'café'],
    ["I don't know", 'dont'],
    ['I don’t know', "don't"],
    ['dont', 'don’t'],
    ['ΟΔΟΣ', 'οδός'],
  ] as const)
    expect(holdsEveryWord(text, typed), `${typed} in ${text}`).toBe(true)
  // A mark that makes another letter is not an accent.
  expect(holdsEveryWord('が', 'か')).toBe(false)
  expect(holdsEveryWord('か\u3099', 'が')).toBe(true)
  expect(foldForSearch('a\nb')).toBe('a b')
})

test('the marks land on the text as it is written', () => {
  expect(marked('Fix the login page', 'login fix')).toEqual(['Fix', 'login'])
  expect(marked('The Cafe\u0301 on the café street', 'cafe')).toEqual(['Cafe\u0301', 'café'])
  expect(marked('🙂 I don’t know, dont ask', 'dont')).toEqual(['don’t', 'dont'])
  expect(marked('été İstanbul login', 'login')).toEqual(['login'])
  // The whole phrase is marked alone; overlapping words are one mark.
  expect(marked('a login fix is a fix', 'login fix')).toEqual(['login fix'])
  expect(marked('logins', 'login gins')).toEqual(['logins'])
  expect(marked('nothing', 'login')).toEqual([])
})

test('the first matches are the phrase, else each word once in the order of the text', () => {
  expect(firstMatches('fix, then a login fix', 'login fix')).toEqual([{ start: 12, end: 21 }])
  expect(firstMatches('fix the login, fix it', 'login fix')).toEqual([
    { start: 0, end: 3 },
    { start: 8, end: 13 },
  ])
  expect(firstMatches('fix', 'login fix')).toBeNull()
})

test('a snippet opens on the first match and holds every word, however far apart', () => {
  const far = `${'a '.repeat(100)}login ${'b '.repeat(400)}parser ${'c '.repeat(100)}`
  const snippet = searchSnippet(far, 'parser login')!
  expect(snippet.startsWith('…')).toBe(true)
  expect(snippet.endsWith('…')).toBe(true)
  expect(snippet.length).toBeLessThan(300)
  expect(holdsEveryWord(snippet, 'parser login')).toBe(true)
  expect(snippet.indexOf('login')).toBe(81)
  expect(searchSnippet('Short login text', 'login')).toBe('Short login text')
  expect(searchSnippet('Short text', 'login')).toBeNull()
})
