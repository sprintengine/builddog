// @vitest-environment jsdom
// A surface panel's SecretField: what is typed goes to `saveSecret` alone,
// with the sites that BuildDog's own line names, and leaves nothing behind.

import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { expect, onTestFinished, test } from 'vitest'

import { ComponentsView } from './ComponentsView'
import { cb, checked, click, n, typeInto } from './componentsTestKit'
import type { ComponentsSaveSecret } from './componentsViewTypes'

const VALUE = 'made-up-value-93471'

function drawField(props: Record<string, unknown>, saveSecret?: ComponentsSaveSecret) {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  const host = document.createElement('div')
  document.body.appendChild(host)
  const root = createRoot(host)
  const sent: unknown[] = []
  const field = n('SecretField', {
    label: 'Weather key',
    name: 'weather-api',
    sites: ['https://api.weather.example', 'https://eu.weather.example:8443'],
    onSaved: cb('saved'),
    ...props,
  })
  act(() =>
    root.render(
      <ComponentsView
        tree={checked(field)}
        revision={1}
        dispatch={(callback, args) => sent.push([callback, args])}
        grantGesture={() => undefined}
        openLink={() => undefined}
        readImage={async () => null}
        {...(saveSecret ? { saveSecret } : {})}
        inert={false}
        locale="en"
      />,
    ),
  )
  onTestFinished(() => {
    act(() => root.unmount())
    host.remove()
  })
  return { host, sent, input: host.querySelector('input'), button: host.querySelector('button') }
}

test('a value is saved for the sites that BuildDog names, and the box is empty after it', async () => {
  const saves: unknown[] = []
  const { host, sent, input, button } = drawField({}, async (callback, secret) => {
    saves.push([callback, secret])
    return { ok: true }
  })
  expect(host.textContent).toContain('only to api.weather.example and eu.weather.example:8443.')
  expect(input!.type).toBe('password')
  expect(button!.disabled).toBe(true)
  typeInto(input!, ` ${VALUE} `)
  await act(async () => click(button!))
  const sites = ['https://api.weather.example', 'https://eu.weather.example:8443']
  expect(saves).toEqual([['saved', { name: 'weather-api', sites, value: VALUE }]])
  expect(input!.value).toBe('')
  expect(sent).toEqual([])
})

test('a refused value stays in its box with the reason under it', async () => {
  const { host, input, button } = drawField({}, async () => ({ ok: false, message: 'Not on this machine.' }))
  typeInto(input!, VALUE)
  await act(async () => click(button!))
  expect(host.querySelector('[role="alert"]')!.textContent).toBe('Not on this machine.')
  expect(input!.value).toBe(VALUE)
})

test('where BuildDog cannot take a value there is no box, and it says what to do', () => {
  const { host, input, button } = drawField({})
  expect([input, button]).toEqual([null, null])
  expect(host.textContent).toContain('update BuildDog on the machine')
})
