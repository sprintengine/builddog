import { expect, test } from 'vitest'

import {
  applySpeechDictionary,
  applySpokenCode,
  cleanTranscript,
  collapseStutters,
  fixSpacing,
  removeHesitations,
  speechVocabulary,
} from './cleanup'

test('hesitation sounds are taken out, with the comma that set them off', () => {
  expect(removeHesitations('Um, I think we should uh ship it.')).toBe('I think we should ship it.')
  expect(removeHesitations('So, um, the build is green.')).toBe('So, the build is green.')
  expect(removeHesitations('It is hmm fine, mm, mostly.')).toBe('It is fine, mostly.')
  expect(removeHesitations('Erm, yes. Uhh, no.')).toBe('Yes. No.')
  expect(removeHesitations('Hmmm the tests, umm, pass')).toBe('The tests, pass')
})

test('a sentence that began with a sound begins with the next word, in a capital', () => {
  expect(removeHesitations('Uh, so the deploy failed.')).toBe('So the deploy failed.')
  expect(removeHesitations('It broke. Um, we roll back.')).toBe('It broke. We roll back.')
  // A word that was not capitalized in the middle of a sentence stays as it was.
  expect(removeHesitations('we um roll back')).toBe('we roll back')
})

test('a real word that contains or resembles a sound is kept', () => {
  for (const text of [
    'The umbrella is under the summer house.',
    'To err is human.',
    'Here is the error, and the hum of the fan.',
    'Hmmmph is not a sound we take out, nor is mmhmm.',
    'Ask the user, the hummus is in the fridge.',
  ])
    expect(removeHesitations(text)).toBe(text)
})

test('a sound after a number is kept, since it may be a unit', () => {
  expect(removeHesitations('Cut it to 5 mm and 3 um wide.')).toBe('Cut it to 5 mm and 3 um wide.')
})

test('a sound written in capitals is kept, since it may be an abbreviation', () => {
  expect(removeHesitations('Take him to the ER now.')).toBe('Take him to the ER now.')
})

test('"um" and "er" are words in other languages, so they stay unless the language is English', () => {
  expect(removeHesitations('Ich komme um 5 Uhr, er wartet.', { language: 'de' })).toBe('Ich komme um 5 Uhr, er wartet.')
  expect(removeHesitations('Comprei um livro.', { language: 'pt-BR' })).toBe('Comprei um livro.')
  // The sounds that no language uses as a word go in every language.
  expect(removeHesitations('Ich, äh, hmm, komme.', { language: 'de' })).toBe('Ich, äh, komme.')
  expect(removeHesitations('We um ship', { language: 'en-GB' })).toBe('We ship')
  expect(removeHesitations('We um ship', { language: null })).toBe('We ship')
})

test('a line break is kept where a sound began the line', () => {
  expect(removeHesitations('First line.\nUm, second line.')).toBe('First line.\nSecond line.')
})

test('negations and numbers are never taken out', () => {
  expect(cleanTranscript("Um, don't, uh, not now. Never 42, no.")).toBe("Don't, not now. Never 42, no.")
  expect(cleanTranscript('Call four four two, uh, one one')).toBe('Call four four two, one one')
})

test('a small word said twice in a row is said once', () => {
  expect(collapseStutters('the the build is is green')).toBe('the build is is green')
  expect(collapseStutters('The the the cache')).toBe('The cache')
  expect(collapseStutters('I I think so')).toBe('I think so')
  expect(collapseStutters('go to to the shop and and back')).toBe('go to the shop and back')
})

test('a word that is doubled on purpose stays doubled', () => {
  for (const text of [
    'I know that that works.',
    'It had had enough.',
    'What it is is a cache.',
    'No no, very very good.',
    'Bye bye.',
    'Dial 4 4 2.',
  ])
    expect(collapseStutters(text)).toBe(text)
})

test('a repeat across punctuation or a line is not a stutter', () => {
  expect(collapseStutters('Give it to. To him.')).toBe('Give it to. To him.')
  expect(collapseStutters('the\nthe end')).toBe('the\nthe end')
})

test('a stutter that a sound sat inside is said once', () => {
  expect(cleanTranscript('Open the um the file.')).toBe('Open the file.')
})

test('"dash dash" and the words of a name make a flag', () => {
  expect(applySpokenCode('dash dash dry run')).toBe('--dry-run')
  expect(applySpokenCode('Run it with dash dash verbose and then check.')).toBe('Run it with --verbose and then check.')
  expect(applySpokenCode('npm test dash dash watch')).toBe('npm test --watch')
  expect(applySpokenCode('use dash dash force dash with dash lease now')).toBe('use --force-with-lease now')
  expect(applySpokenCode('add dash dash no verify, please')).toBe('add --no-verify, please')
})

test('a spoken flag that runs on too long takes only its first word', () => {
  expect(applySpokenCode('dash dash dry run every single test here')).toBe('--dry run every single test here')
})

test('a single "dash", or "dash dash" before a stop word, is left as it was', () => {
  for (const text of ['Make a dash for it.', 'dash dash and then', 'Add a dash, then dash dash.']) {
    expect(applySpokenCode(text)).toBe(text)
  }
})

test('"underscore" between two words joins them into one identifier', () => {
  expect(applySpokenCode('foo underscore bar')).toBe('foo_bar')
  expect(applySpokenCode('set max underscore retry underscore count to 3')).toBe('set max_retry_count to 3')
  expect(applySpokenCode('the field user underscore id')).toBe('the field user_id')
  expect(applySpokenCode('v underscore 2')).toBe('v_2')
})

test('"underscore" used as a verb is left as it was', () => {
  for (const text of [
    'I want to underscore the point.',
    'This should underscore how much it matters.',
    'We underscore it.',
    'Underscore this.',
  ])
    expect(applySpokenCode(text)).toBe(text)
})

test('spacing is fixed without touching what the words say', () => {
  expect(fixSpacing('  Hello ,  world  .  ')).toBe('Hello, world.')
  expect(fixSpacing(', , so , .')).toBe('so.')
  expect(fixSpacing('one\n  two')).toBe('one\ntwo')
  expect(fixSpacing('a,, b')).toBe('a, b')
})

test('the dictionary replaces each misspelling with its term, on whole words and in any case', () => {
  const dictionary = [
    { term: 'BuildDog', misspellings: ['build dog', 'bill dog'] },
    { term: 'Kubernetes', misspellings: ['cooper netties'] },
    { term: 'gRPC', misspellings: ['grpc', 'g r p c'] },
  ]
  expect(applySpeechDictionary('Open Build Dog and Bill  dog.', dictionary)).toBe('Open BuildDog and BuildDog.')
  expect(applySpeechDictionary('deploy to cooper netties over GRPC', dictionary)).toBe('deploy to Kubernetes over gRPC')
  // Not inside another word.
  expect(applySpeechDictionary('rebuild dogs grpcio', dictionary)).toBe('rebuild dogs grpcio')
})

test('a term the dictionary writes is not rewritten again by another entry', () => {
  const dictionary = [
    { term: 'Go', misspellings: ['goal'] },
    { term: 'Golang', misspellings: ['go'] },
  ]
  expect(applySpeechDictionary('goal', dictionary)).toBe('Go')
})

test('the dictionary does not change a term that it does not list as a misspelling', () => {
  expect(applySpeechDictionary('let us go', [{ term: 'Go', misspellings: [] }])).toBe('let us go')
})

test('the terms of the dictionary are its vocabulary, each once', () => {
  expect(
    speechVocabulary([
      { term: 'BuildDog', misspellings: ['build dog'] },
      { term: ' Kubernetes ', misspellings: [] },
      { term: 'BuildDog', misspellings: [] },
      { term: '', misspellings: ['x'] },
    ]),
  ).toEqual(['BuildDog', 'Kubernetes'])
})

test('the whole cleanup leaves clean text as it was', () => {
  for (const text of [
    'Ship the fix to main, then tell the team.',
    "Don't merge it until CI is green.",
    'Rename foo_bar to --dry-run.',
    '',
  ])
    expect(cleanTranscript(text)).toBe(text)
})

test('the whole cleanup on a dictated sentence', () => {
  expect(cleanTranscript('Um, run the the tests with dash dash dry run and, uh, set user underscore name.')).toBe(
    'Run the tests with --dry-run and, set user_name.',
  )
})
