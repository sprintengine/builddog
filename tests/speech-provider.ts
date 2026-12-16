// A speech provider for the tests: an extension whose worker answers
// `transcribe` from the recording that it is handed, as a provider that sends
// the file to a speech server would. It reads the WAV file at the path, and
// answers the words that a test asked for and how long the recording is, so a
// test can tell that the bytes reached the worker whole. A recording that is
// longer than three seconds fails, with words, as a server that is down does.
// `polish` ends the text with a full stop, unless the draft before the
// cursor says "fail polish".

import type { TestExtension } from './extension-workers'

const SPEECH_WORKER = `
const { readFileSync } = require('node:fs')
const methods = (studio) => ({
  transcribe: {
    access: 'read',
    params: (value) => ({ ok: true, params: value }),
    handler: async ({ audio, language, vocabulary }) => {
      const bytes = readFileSync(audio.path)
      if (audio.durationMs > 3000) return { ok: false, code: 'speech_failed', message: 'The speech server is down.' }
      const samples = (bytes.length - 44) / 2
      const words = ['um, so the the', 'build dog', 'heard', String(samples), 'samples']
      if (language) words.push('in', language)
      if (vocabulary && vocabulary.length > 0) words.push('knowing', vocabulary.join(' and '))
      return { ok: true, result: { text: words.join(' ') } }
    },
  },
  polish: {
    access: 'read',
    params: (value) => ({ ok: true, params: value }),
    handler: async ({ text, before }) =>
      before === 'fail polish'
        ? { ok: false, code: 'speech_failed', message: 'The model is asleep.' }
        : { ok: true, result: { text: text + '.' } },
  },
})
exports.activate = (studio) => studio.registerMethods(methods(studio))
`

/** The provider, as `startWorkerHarness` installs it: `local.speech-fixture/fake`. */
export const FAKE_SPEECH_PROVIDER: TestExtension = {
  id: 'speech-fixture',
  name: 'Speech fixture',
  main: SPEECH_WORKER,
  permissions: ['speech:provide'],
  speechProviders: [{ id: 'fake', name: 'Fake speech', transcribe: 'transcribe', polish: 'polish', languages: ['en'] }],
}
