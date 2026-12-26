// @vitest-environment jsdom
import { act, useState } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'

import { copy } from '../../../../shared/copy'
import { useNotificationStore } from '../../store/notificationStore'
import { useToastStore } from '../../store/toastStore'
import { failureToastFor } from '../../utils/logEntries'
import { SettingCard, Switch } from '../ui'
import { confirmAction, ConfirmActionHost } from './confirmAction'
import { UnreadableRow } from './StateRows'
import { useAction } from './useAction'
import { useRead } from './useRead'

let root: Root
let host: HTMLElement

beforeEach(() => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  useToastStore.setState({ toasts: [] })
  useNotificationStore.setState({ notifications: [] })
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
})
afterEach(async () => {
  await act(async () => root.unmount())
  host.remove()
})

const render = (node: React.ReactNode) => act(async () => root.render(node))
const button = (name: string) =>
  [...document.querySelectorAll('button')].find((each) => each.textContent?.trim() === name)
const press = (name: string) => act(async () => button(name)?.click())

function Toggle({ write, failed = 'x' }: { write: (on: boolean) => Promise<unknown>; failed?: string }) {
  const [on, setOn] = useState(false)
  const action = useAction()
  return (
    <Switch
      ariaLabel="Keep awake"
      checked={on}
      disabled={action.busy('awake')}
      onChange={(next) =>
        void action.run({
          key: 'awake',
          failed,
          act: () => write(next),
          apply: () => setOn(next),
          undo: () => setOn(!next),
        })
      }
    />
  )
}
const toggle = () => document.querySelector<HTMLButtonElement>('[role="switch"]')!

test('a change shows at once, is busy until the answer, and success says nothing', async () => {
  let answer = (_: unknown) => {}
  await render(<Toggle write={() => new Promise((resolve) => (answer = resolve))} />)
  await act(async () => toggle().click())
  expect(toggle().getAttribute('aria-checked')).toBe('true')
  expect(toggle().disabled).toBe(true)
  await act(async () => answer(undefined))
  expect(toggle().disabled).toBe(false)
  expect(useToastStore.getState().toasts).toEqual([])
})

test.each([
  ['a throw', () => Promise.reject(new Error('EACCES: permission denied'))],
  ['a refusal', () => Promise.resolve({ ok: false, message: 'EACCES: permission denied' })],
])('%s puts the old value back and says why, and Try again asks again', async (kind, fail) => {
  // A title of its own: the log drops a repeat of the same failure within seconds.
  const failed = `Couldn’t change Keep awake (${kind})`
  const write = vi.fn<(on: boolean) => Promise<unknown>>().mockImplementationOnce(fail).mockResolvedValue(undefined)
  await render(<Toggle write={write} failed={failed} />)
  await act(async () => toggle().click())
  expect(toggle().getAttribute('aria-checked')).toBe('false')
  const [toast] = useToastStore.getState().toasts
  expect(toast).toMatchObject({
    tone: 'error',
    title: failed,
    description: copy.utils.plainError.notAllowed,
    detail: 'EACCES: permission denied',
  })
  // Filed for later, and not told twice.
  const [entry] = useNotificationStore.getState().notifications
  expect(entry?.details).toBe('EACCES: permission denied')
  expect(failureToastFor(entry!, { onScreenWorkspaceId: null, openLog: () => {}, dismiss: () => {} })).toBeNull()

  await act(async () => toast!.actions![0]!.run())
  expect(write).toHaveBeenCalledTimes(2)
  expect(toggle().getAttribute('aria-checked')).toBe('true')
  expect(useToastStore.getState().toasts).toEqual([])
})

const question = (act: () => Promise<unknown>) => ({
  title: 'Revoke mac-mini?',
  body: 'It can’t open your chats any more.',
  confirmLabel: 'Revoke',
  pendingLabel: 'Revoking…',
  failed: 'Couldn’t revoke mac-mini',
  act,
})

test('a confirmed act runs in its dialog, which stays with the reason until it works', async () => {
  const revoke = vi.fn().mockRejectedValueOnce(new Error('connect ECONNREFUSED ::1')).mockResolvedValue({ ok: true })
  await render(<ConfirmActionHost />)
  let did: boolean | null = null
  await act(async () => void confirmAction(question(revoke)).then((answer) => (did = answer)))
  expect(revoke).not.toHaveBeenCalled()
  await press('Revoke')
  expect(document.body.textContent).toContain('Couldn’t revoke mac-mini')
  expect(document.body.textContent).toContain(copy.utils.plainError.refused)
  expect(did).toBeNull()
  await press(copy.actions.tryAgain)
  expect(revoke).toHaveBeenCalledTimes(2)
  expect(did).toBe(true)
  expect(document.querySelector('[role="dialog"]')).toBeNull()
})

test('cancelling does nothing, and a dialog closed while it works says a failure in a toast', async () => {
  const revoke = vi.fn()
  await render(<ConfirmActionHost />)
  let did: boolean | null = null
  await act(async () => void confirmAction(question(revoke)).then((answer) => (did = answer)))
  await press(copy.actions.cancel)
  expect(did).toBe(false)
  expect(revoke).not.toHaveBeenCalled()

  let fail = (_: Error) => {}
  await act(async () => void confirmAction(question(() => new Promise((_resolve, reject) => (fail = reject)))))
  await press('Revoke')
  expect(button('Revoking…')?.getAttribute('aria-disabled')).toBe('true')
  await press(copy.actions.close)
  await act(async () => fail(new Error('read ECONNRESET')))
  expect(useToastStore.getState().toasts[0]?.title).toBe('Couldn’t revoke mac-mini')
})

test('a new question does not answer for one whose act is running', async () => {
  let done = () => {}
  await render(<ConfirmActionHost />)
  const answers: Array<[string, boolean]> = []
  const ask = (name: string, run: () => Promise<unknown>) =>
    act(async () => void confirmAction(question(run)).then((answer) => answers.push([name, answer])))
  await ask('first', () => new Promise<void>((resolve) => (done = resolve)))
  await press('Revoke')
  await ask('second', vi.fn())
  expect(answers).toEqual([])
  await act(async () => done())
  expect(answers).toEqual([['first', true]])
  expect(button('Revoke'), 'the new question stays up').toBeTruthy()
  await ask('third', vi.fn())
  expect(answers.at(-1), 'one that was only asked gives way').toEqual(['second', false])
})

test('a setting that cannot be read keeps its row, with the reason and Try again', async () => {
  const read = vi.fn().mockRejectedValueOnce(new Error('connect ECONNREFUSED ::1')).mockResolvedValue('Banner')
  function Row() {
    const { value, error, reading, retry } = useRead<string>(read)
    return error ? (
      <SettingCard>
        <UnreadableRow label="Notifications" error={error} reading={reading} onRetry={retry} />
      </SettingCard>
    ) : (
      <p>{value}</p>
    )
  }
  await render(<Row />)
  expect(host.textContent).toContain('Notifications')
  expect(host.textContent).toContain(copy.utils.plainError.refused)
  await press(copy.actions.tryAgain)
  expect(host.textContent).toBe('Banner')
})
