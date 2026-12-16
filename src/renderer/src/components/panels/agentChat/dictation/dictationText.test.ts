import { describe, expect, test } from 'vitest'

import { dictationContext, insertDictatedText, mapOffsetThroughEdit } from './dictationText'

describe('mapOffsetThroughEdit', () => {
  test('a place before an edit stays where it was', () => {
    expect(mapOffsetThroughEdit('hello world', 'hello world, friend', 5)).toBe(5)
  })

  test('a place after an edit moves by what was typed or deleted before it', () => {
    expect(mapOffsetThroughEdit('hello world', 'oh hello world', 6)).toBe(9)
    expect(mapOffsetThroughEdit('oh hello world', 'hello world', 9)).toBe(6)
  })

  test('text typed at the place itself goes after it, so the words spoken first come first', () => {
    expect(mapOffsetThroughEdit('ab cd', 'ab typed cd', 3)).toBe(3)
  })

  test('a place inside a span that was replaced moves to the end of what replaced it', () => {
    expect(mapOffsetThroughEdit('hello world', 'helrld', 6)).toBe(3)
    expect(mapOffsetThroughEdit('one two three', 'one 2 three', 5)).toBe(5)
  })

  test('a draft that was sent and emptied puts the place at its start', () => {
    expect(mapOffsetThroughEdit('a message that went', '', 10)).toBe(0)
  })

  test('a place past the end is held to the text', () => {
    expect(mapOffsetThroughEdit('abc', 'abc', 99)).toBe(3)
  })

  test('several edits in a row carry the place through each', () => {
    let text = 'Fix the bug in .'
    let offset = 15
    for (const next of ['Please fix the bug in .', 'Please fix the bug in @src/app.ts .', 'Please fix the bug in .']) {
      offset = mapOffsetThroughEdit(text, next, offset)
      text = next
    }
    expect(text.slice(0, offset)).toBe('Please fix the bug in ')
  })
})

describe('insertDictatedText', () => {
  test('words are spaced off the words around them', () => {
    expect(insertDictatedText('fix thebug', 7, 'flaky')).toEqual({
      text: 'fix the flaky bug',
      caret: 14,
      inserted: true,
    })
  })

  test('no space is added where one already is', () => {
    expect(insertDictatedText('fix  bug', 4, 'the').text).toBe('fix the bug')
  })

  test('an empty draft takes the words as they are', () => {
    expect(insertDictatedText('', 0, '  hello there  ')).toEqual({ text: 'hello there', caret: 11, inserted: true })
  })

  test('punctuation after the place, and brackets around it, are not spaced off', () => {
    expect(insertDictatedText('see (', 5, 'the log').text).toBe('see (the log')
    expect(insertDictatedText('see .', 4, 'the log').text).toBe('see the log.')
    expect(insertDictatedText('say', 3, ', please').text).toBe('say, please')
  })

  test('blank text changes nothing', () => {
    expect(insertDictatedText('draft', 2, '   ')).toEqual({ text: 'draft', caret: 2, inserted: false })
  })
})

describe('dictationContext', () => {
  test('takes the draft on each side of the place, up to the limit', () => {
    expect(dictationContext('abcdefgh', 4, 3)).toEqual({ before: 'bcd', after: 'efg' })
    expect(dictationContext('abc', 1)).toEqual({ before: 'a', after: 'bc' })
  })

  test('never cuts a character that takes two code units in half', () => {
    const draft = 'x😀abc😀y'
    // The cut on the left would leave the second half of the first face alone.
    expect(dictationContext(draft, 6, 4)).toEqual({ before: 'abc', after: '😀y' })
    // The cut on the right would leave the first half of the second face alone.
    expect(dictationContext(draft, 3, 4)).toEqual({ before: 'x😀', after: 'abc' })
  })
})
