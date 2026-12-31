// @vitest-environment jsdom
import { expect, test } from 'vitest'

import { quoteKeyOf } from './quote-key'

const press = (key: string, init: KeyboardEventInit = {}, on: Element | null = document.body, mac = true) =>
  quoteKeyOf(new KeyboardEvent('keydown', { key, ...init }), on, mac)
const element = (html: string) => {
  document.body.innerHTML = html
  return document.body.querySelector('[data-on]')!
}

test('a character is the box’s, and what copies, extends or scrolls is not', () => {
  expect(press('w')).toEqual({ text: 'w' })
  expect(press('É')).toEqual({ text: 'É' })
  expect(press('c', { metaKey: true })).toBeNull()
  expect(press('a', { ctrlKey: true }, document.body, false)).toBeNull()
  expect(press('ArrowRight', { shiftKey: true })).toBeNull()
  expect(press(' ')).toBeNull()
  expect(press('Shift')).toBeNull()
  expect(press('Enter')).toBe('quote')
  expect(press('Escape')).toBe('close')
})

test('a character that needs Option or AltGr is one too, and a dead key brings the keyboard', () => {
  expect(press('ż', { altKey: true })).toEqual({ text: 'ż' })
  expect(press('f', { altKey: true }, document.body, false)).toBeNull()
  expect(press('€', { altKey: true, ctrlKey: true, modifierAltGraph: true }, document.body, false)).toEqual({
    text: '€',
  })
  expect(press('Dead', { altKey: true })).toEqual({ text: '' })
  expect(press('Process')).toEqual({ text: '' })
})

test('a field and a menu keep their keys, and a button its Enter', () => {
  for (const html of [
    '<input data-on>',
    '<div contenteditable="true"><p data-on></p></div>',
    '<div role="menu"><p data-on></p></div>',
  ])
    expect(press('w', {}, element(html)), html).toBeNull()
  const button = element('<button data-on></button>')
  expect(press('Enter', {}, button)).toBeNull()
  expect(press('w', {}, button)).toEqual({ text: 'w' })
})
