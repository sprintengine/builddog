import { describe, expect, test } from 'vitest'

import type { StudioSpeechStatus } from '../../../../../../../packages/studio-protocol/src/speech'
import { dictationServer, dictationUnsupportedReason } from './dictationReach'

const provider = {
  key: 'local.speech/fake',
  name: 'Fake speech',
  extensionId: 'local.speech',
  extensionName: 'Speech',
  polish: false,
}
const withProvider: StudioSpeechStatus = {
  providers: [provider],
  selected: provider.key,
  polish: { available: false, enabled: false },
}
const none: StudioSpeechStatus = { providers: [], selected: null, polish: { available: false, enabled: false } }

const rule = (overrides: Partial<Parameters<typeof dictationServer>[0]> = {}) =>
  dictationServer({
    unsupported: null,
    drivable: true,
    chat: { offered: true, status: withProvider },
    window: { offered: true, status: withProvider, anotherMachine: false },
    ...overrides,
  })

describe('which BuildDog turns a chat’s recordings into text', () => {
  test('the chat’s own, when it serves dictation and lists a provider', () => {
    expect(rule()).toBe('chat')
  })

  test('the window’s own on this computer, when the chat’s has no provider', () => {
    expect(rule({ chat: { offered: true, status: none } })).toBe('window')
    expect(rule({ chat: { offered: false, status: null } })).toBe('window')
  })

  test('never a BuildDog on another machine than the window in place of the chat’s', () => {
    expect(
      rule({
        chat: { offered: true, status: none },
        window: { offered: true, status: withProvider, anotherMachine: true },
      }),
    ).toBeNull()
  })

  test('none, so no microphone, when neither lists a provider', () => {
    expect(
      rule({ chat: { offered: true, status: none }, window: { offered: true, status: none, anotherMachine: false } }),
    ).toBeNull()
  })

  test('none before either has answered', () => {
    expect(
      rule({ chat: { offered: true, status: null }, window: { offered: true, status: null, anotherMachine: false } }),
    ).toBeNull()
  })

  test('none for a chat that this client only reads', () => {
    expect(rule({ drivable: false })).toBeNull()
  })

  test('none in a page that cannot record', () => {
    expect(rule({ unsupported: 'the page is not a secure context' })).toBeNull()
  })
})

describe('whether a page can record', () => {
  const scope = (overrides: Record<string, unknown>) =>
    ({
      isSecureContext: true,
      navigator: { mediaDevices: { getUserMedia: () => undefined } },
      AudioWorkletNode: function AudioWorkletNode() {},
      ...overrides,
    }) as unknown as typeof globalThis

  test('a secure page with a microphone and an audio worklet can', () => {
    expect(dictationUnsupportedReason(scope({}))).toBeNull()
  })

  test('a page over plain HTTP cannot, and says why', () => {
    expect(dictationUnsupportedReason(scope({ isSecureContext: false }))).toMatch(/secure context/u)
  })

  test('a page without getUserMedia or an audio worklet cannot', () => {
    expect(dictationUnsupportedReason(scope({ navigator: {} }))).toMatch(/getUserMedia/u)
    expect(dictationUnsupportedReason(scope({ AudioWorkletNode: undefined }))).toMatch(/AudioWorklet/u)
  })
})
