# Speech providers

A speech provider turns a person's dictation into text. BuildDog records the
voice, in the composer on this machine, on a paired machine or on the phone,
and hands the recording to the provider that the person chose. The provider
answers the words that it heard. BuildDog then tidies them up and puts them
into the draft.

BuildDog has no speech engine of its own. A provider is a worker extension
that calls one: a speech server that you host on your network, a model that
runs on this machine, or a service that you hold an API key for. The worker
runs on the machine that BuildDog's server runs on, so a recording made on
the phone is transcribed there too.

## Declaring a provider

List each provider in extension.json, worker tier only, with the
`speech:provide` permission:

```json
{
  "tier": "worker",
  "main": "src/main.ts",
  "permissions": ["speech:provide"],
  "contributes": {
    "speechProviders": [
      {
        "id": "server",
        "name": "My speech server",
        "transcribe": "transcribe",
        "polish": "polish",
        "languages": ["en", "de"]
      }
    ]
  }
}
```

- `id` names the provider within the extension. BuildDog stores the person's
  choice as `<extension key>/<id>`, so keep it stable.
- `name` is what the person reads when they choose a provider.
- `transcribe` names the worker method that turns a recording into text.
- `polish` (optional) names the worker method that rewrites the text as
  written prose. BuildDog calls it only when the person turned polishing on.
- `languages` (optional) lists the BCP 47 tags that the provider understands,
  for clients to show. Leave it out when the provider takes any language.

An extension may contribute up to eight providers, for example one for each
model that a server offers.

## Serving the methods

Register the methods with `studio.registerMethods`, as any worker method is
registered. `speechProviderMethods` builds the registrations for you: it
checks what BuildDog hands each method, answers what your function returns,
and answers an error that your function throws as a failure whose message
the person reads.

```ts
import { readFile } from 'node:fs/promises'

import { speechProviderMethods, type MainHost } from '@builddog/extension-sdk'

export function activate(studio: MainHost): void {
  studio.registerMethods(
    speechProviderMethods({
      transcribe: async ({ audio, language, vocabulary }) => {
        const response = await fetch('https://speech.example.com/transcribe', {
          method: 'POST',
          headers: { 'content-type': 'audio/wav' },
          body: await readFile(audio.path),
        })
        if (!response.ok) throw new Error(`The speech server answered ${response.status}.`)
        const { text } = (await response.json()) as { text: string }
        return { text }
      },
    }),
  )
}
```

The methods are BuildDog's own to call. A window, a paired device or another
app that calls one through `extension.read` or `extension.operate` is refused,
so the path that `transcribe` is handed is always one that BuildDog wrote.
Register them with `access: 'read'`, which `speechProviderMethods` does.

The `speech-provider` template starts a project from a worker that sends each
recording to a speech server whose address the person sets in Settings.

## transcribe

BuildDog calls `transcribe` with:

```ts
{
  audio: {
    path: string            // a WAV file that BuildDog wrote for this call
    format: 'wav'
    sampleRate: 16000
    channels: 1
    bitsPerSample: 16
    durationMs: number
  }
  language?: string         // a BCP 47 tag, when the person or the client named one
  vocabulary?: string[]     // the person's dictionary: names and terms to expect
}
```

and takes back:

```ts
{
  text: string              // the words that the provider heard
  cleaned?: boolean         // true when the text is already tidied up
}
```

The recording is always 16 kHz, mono, 16-bit PCM in a WAV file, whatever the
client recorded it with, so a provider never converts audio. The file sits in
a folder of its own that only this user may read, and BuildDog deletes it as
soon as `transcribe` answers, fails or runs out of time. Read it during the
call, and do not keep its path.

BuildDog waits two minutes (`SPEECH_TRANSCRIBE_TIMEOUT_MS`) for an answer. A
recording may run to about seventeen minutes, so a provider that sends long
recordings to a slow server should stream the file rather than read it whole.

Answer the raw words. Unless you answer `cleaned: true`, BuildDog takes out
hesitations ("um", "uh"), words said twice by accident ("the the") and turns
spoken code into code ("dash dash force" becomes `--force`). Answer
`cleaned: true` only when your engine already does this; BuildDog then leaves
the text as it is, except for the person's dictionary, which it always
applies.

Use `vocabulary` as a hint when your engine takes one, for example as an
initial prompt or a list of boosted phrases. BuildDog also replaces the
misspellings that the person listed, after your answer, so an engine that
takes no hints still gets the names right.

## polish

When the provider names `polish` and the person turned polishing on,
BuildDog calls it after the cleanup, with:

```ts
{
  text: string              // the cleaned text
  before?: string           // up to 1000 characters of the draft before the cursor
  after?: string            // up to 1000 characters of the draft after it
  vocabulary?: string[]
}
```

and takes back `{ text }`. Polishing is meant for a language model that turns
spoken words into written prose: punctuation, capitals, and sentences that
fit the draft around them. It must keep the meaning. BuildDog waits thirty
seconds (`SPEECH_POLISH_TIMEOUT_MS`). When polishing fails or runs out of
time, BuildDog uses the text without polish and tells the person why.

## What the person sees

- With no provider installed, the clients show no microphone.
- With one provider, BuildDog uses it.
- With several, the person chooses one in Settings. BuildDog never falls back
  to another provider on its own: when the chosen one fails or is removed,
  the person is told, and nothing is sent anywhere else.
- A thrown error's message is shown to the person beside the provider's
  name, so write it as a sentence that says what to do ("Set the address of
  your speech server in Settings.").

## Talking to a speech server

Any protocol that Node can speak works. Plain HTTP with the WAV file as the
body, as above, is the simplest. A server that speaks gRPC is reached the
same way with a gRPC client library in the worker (for example
`@grpc/grpc-js`), which streams the file in chunks: read it with
`createReadStream(audio.path)` and send each chunk as a message. Keep the
server's address and any key in the extension's settings (`settings:own`) or
its secrets (`secrets:own`), never in the code.
