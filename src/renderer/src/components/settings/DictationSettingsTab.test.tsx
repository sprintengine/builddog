// @vitest-environment jsdom
//
// Settings › Dictation: with nothing that turns speech into text, the page is
// the way to get one and nothing else. A save that fails puts the old value
// back, and a word taken out can be put back where it was.
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'

const reach = vi.hoisted(() => ({ value: { served: true, status: null as unknown } }))
const api = vi.hoisted(() => ({ get: vi.fn(), update: vi.fn() }))
vi.mock('../panels/agentChat/dictation/dictationReach', () => ({ useWindowSpeechStatus: () => reach.value }))
vi.mock('../../studio/agentSettings', () => ({
  windowHasStudio: () => false,
  agentSettingsApi: {
    launchSettingsGet: api.get,
    launchSettingsUpdate: api.update,
    onLaunchSettingsChanged: () => () => undefined,
  },
}))

import { useToastStore } from '../../store/toastStore'
import { DictationSettingsTab } from './DictationSettingsTab'

const provider = { key: 'a', name: 'Voice', extensionName: 'Voice', languages: null, polish: false }
const withProvider = { providers: [provider], selected: 'a', polish: { available: true, enabled: false } }
const open = vi.fn()
let host: HTMLDivElement
let root: Root

beforeEach(() => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  useToastStore.setState({ toasts: [] })
  api.get.mockResolvedValue({
    settings: {
      speech: { provider: null, polish: false, language: null, dictionary: [{ term: 'Acme', misspellings: [] }] },
    },
  })
  host = document.body.appendChild(document.createElement('div'))
  root = createRoot(host)
})
afterEach(() => {
  act(() => root.unmount())
  host.remove()
  vi.clearAllMocks()
})
const show = (status: unknown) => {
  reach.value = { served: true, status }
  return act(async () => root.render(<DictationSettingsTab onOpenExtensions={open} />))
}
const toasts = () => useToastStore.getState().toasts

test('with no provider the page offers the way to one, and no setting that does nothing', async () => {
  await show({ providers: [], selected: null, polish: { available: false, enabled: false } })
  expect(host.textContent).not.toContain('Language')
  const find = [...host.querySelectorAll('button')].find((each) => each.textContent === 'Find an extension')!
  act(() => find.click())
  expect(open).toHaveBeenCalled()
})

test('a save that fails puts the switch back and says why', async () => {
  await show(withProvider)
  api.update.mockRejectedValue(new Error('connect ETIMEDOUT'))
  const toggle = host.querySelector<HTMLButtonElement>('[role="switch"]')!
  await act(async () => toggle.click())
  expect(toggle.getAttribute('aria-checked')).toBe('false')
  expect(toasts()[0]!.title).toBe('Couldn’t save the dictation settings')
})

test('a word taken out comes back with Undo', async () => {
  api.update.mockResolvedValue({})
  await show(withProvider)
  await act(async () => host.querySelector<HTMLButtonElement>('[aria-label="Remove Acme"]')!.click())
  expect(api.update).toHaveBeenLastCalledWith({ speech: { dictionary: [] } })
  await act(async () => toasts()[0]!.actions![0]!.run())
  expect(api.update).toHaveBeenLastCalledWith({ speech: { dictionary: [{ term: 'Acme', misspellings: [] }] } })
})

async function addWord(word: string) {
  const field = host.querySelector<HTMLInputElement>('[aria-label="Add a word or a name"]')!
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(field, word)
    field.dispatchEvent(new Event('input', { bubbles: true }))
  })
  await act(async () => host.querySelector<HTMLButtonElement>('[aria-label="Add"]')!.click())
}
const savedWords = () => api.update.mock.lastCall![0].speech.dictionary.map((entry: { term: string }) => entry.term)
const shownWords = () =>
  [...host.querySelectorAll<HTMLInputElement>('li input:first-child')].map((each) => each.value).filter(Boolean)

test('a save that failed and is tried again keeps the words saved since', async () => {
  await show(withProvider)
  api.update.mockRejectedValueOnce(new Error('connect ETIMEDOUT')).mockResolvedValue({})
  await addWord('Kestrel')
  await addWord('Heron')
  expect(savedWords()).toEqual(['Acme', 'Heron'])
  await act(async () =>
    toasts()[0]!
      .actions!.find((each) => each.label === 'Try again')!
      .run(),
  )
  expect(savedWords()).toEqual(['Acme', 'Heron', 'Kestrel'])
  expect(shownWords()).toEqual(['Acme', 'Heron', 'Kestrel'])
})

test('a save that fails after another was asked for takes back its own word alone', async () => {
  await show(withProvider)
  let refuse!: (error: Error) => void
  api.update.mockReturnValueOnce(new Promise((_, reject) => (refuse = reject))).mockResolvedValue({})
  await addWord('Kestrel')
  await addWord('Heron')
  expect(shownWords()).toEqual(['Acme', 'Kestrel', 'Heron'])
  await act(async () => refuse(new Error('connect ETIMEDOUT')))
  expect(savedWords()).toEqual(['Acme', 'Heron'])
  expect(shownWords()).toEqual(['Acme', 'Heron'])
})

test('the Add button adds the word that was typed', async () => {
  api.update.mockResolvedValue({})
  await show(withProvider)
  await addWord('Kestrel')
  expect(api.update).toHaveBeenLastCalledWith({
    speech: {
      dictionary: [
        { term: 'Acme', misspellings: [] },
        { term: 'Kestrel', misspellings: [] },
      ],
    },
  })
})

test('settings that cannot be read say so, with the way to ask again', async () => {
  api.get.mockRejectedValueOnce(new Error('connect ETIMEDOUT'))
  await show(withProvider)
  expect(host.textContent).toContain('Try again')
})
