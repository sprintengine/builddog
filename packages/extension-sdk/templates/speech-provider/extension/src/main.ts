import { readFile } from 'node:fs/promises'

import { speechProviderMethods, type MainHost, type SpeechTranscribeParams } from '@builddog/extension-sdk'

// The worker: BuildDog loads extension/src/main.ts in Node, as written, and
// calls `activate` with a `studio` for this extension.
//
// When a person dictates, on this machine, on a paired machine or on their
// phone, BuildDog records the voice as a WAV file of 16 kHz, mono, 16-bit
// PCM, writes it to a temporary file on the machine that this extension runs
// on, and calls `transcribe` with its path. This worker sends the file to the
// speech server whose address is set in Settings, and answers the text that
// the server sends back. BuildDog deletes the file once `transcribe` answers,
// and then takes out hesitations and repeated words, so the server's text may
// be the raw words that it heard.
//
// The methods are BuildDog's own to call: no window, device or other app can
// call them, so `transcribe` is only ever handed a path that BuildDog wrote.
// Each is declared in extension.json (`contributes.speechProviders`), and
// needs the "speech:provide" permission.
export function activate(studio: MainHost): void {
  studio.registerMethods(
    speechProviderMethods({
      transcribe: async (params) => ({ text: await transcribe(studio, params) }),
    }),
  )
}

/** Send the recording to the speech server, and answer the text that it heard. */
export async function transcribe(studio: MainHost, { audio, language }: SpeechTranscribeParams): Promise<string> {
  const endpoint = await studio.getModuleAppState<string>('endpoint')
  // A thrown error's message is what the person reads, so it says what to do.
  if (!endpoint) throw new Error('Set the address of your speech server in Settings, under this extension.')
  const url = new URL(endpoint)
  if (language) url.searchParams.set('language', language)
  let response: Response
  try {
    response = await fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'audio/wav' },
      body: await readFile(audio.path),
      // BuildDog waits two minutes for an answer: give up a little before it does.
      signal: AbortSignal.timeout(110_000),
    })
  } catch {
    throw new Error(`The speech server at ${url.host} could not be reached.`)
  }
  if (!response.ok) throw new Error(`The speech server answered ${response.status} ${response.statusText}.`)
  const body = (await response.json().catch(() => null)) as { text?: unknown } | null
  if (typeof body?.text !== 'string') throw new Error('The speech server did not answer with text.')
  return body.text
}
