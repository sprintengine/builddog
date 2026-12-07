// @vitest-environment jsdom
// A components panel's Menu: the app's menu opened from the panel's button, or
// a card's context menu reached through the card, with focus handed back once.

import { act } from 'react'
import { afterEach, expect, test, vi } from 'vitest'

import { cb, click, draw, key, n, settle, type Drawn } from './componentsTestKit'

let drawn: Drawn | null = null
afterEach(() => {
  vi.restoreAllMocks()
  drawn?.unmount()
  drawn = null
})

const items = [
  n('MenuItem', { label: 'Rename', icon: 'edit', onSelect: cb('rename') }),
  n('MenuItem', { label: 'Archive', disabled: true, onSelect: cb('archive') }),
  n('MenuItem', { label: 'Delete', tone: 'danger', onSelect: cb('delete') }),
]

const menuItems = () => Array.from(document.body.querySelectorAll<HTMLButtonElement>('[role="menuitem"]'))
const itemNamed = (name: string) => menuItems().find((item) => item.textContent === name)!

test('the button opens the app’s menu, and an item chosen closes it and gives focus back to the button', async () => {
  drawn = draw(n('Menu', { label: 'Task actions' }, [n('Button', { variant: 'ghost' }, ['More']), ...items]))
  const button = drawn.host.querySelector('button')!
  expect(button.getAttribute('aria-haspopup')).toBe('menu')
  expect(button.disabled).toBe(false)
  click(button)
  await settle()
  const menu = document.body.querySelector('[role="menu"]')!
  expect(menu.getAttribute('aria-label')).toBe('Task actions')
  expect(menuItems().map((item) => item.textContent)).toEqual(['Rename', 'Archive', 'Delete'])
  expect(itemNamed('Archive').disabled).toBe(true)
  expect(itemNamed('Delete').className).toContain('--tone-error')
  click(itemNamed('Rename'))
  await settle()
  expect(drawn.sent).toEqual([{ callback: 'rename', args: [] }])
  expect(document.body.querySelector('[role="menu"]')).toBeNull()
  expect(document.activeElement).toBe(button)
})

test('an item chosen the moment its menu opens grants no gesture; one that has stood still does', async () => {
  let now = 1000
  vi.spyOn(performance, 'now').mockImplementation(() => now)
  const tree = n('Menu', { label: 'Links' }, [
    n('IconButton', { icon: 'more', label: 'More' }),
    n('MenuItem', { label: 'Open in browser', onSelect: cb('open') }),
  ])
  drawn = draw(tree)
  const button = drawn.host.querySelector('button')!
  click(button)
  await settle()
  click(itemNamed('Open in browser'))
  await settle()
  expect(drawn.grants).toBe(0)
  click(button)
  await settle()
  now += 600
  click(itemNamed('Open in browser'))
  await settle()
  expect(drawn.grants).toBe(1)
  expect(drawn.sent.map((each) => each.callback)).toEqual(['open', 'open'])
})

test('a card’s context menu opens from the card, by a right-click or Shift+F10, and is no mark of its own', async () => {
  const card = n('BoardCard', { id: 'a', title: 'Write the tests', onPress: cb('press') }, [
    n('Text', {}, ['opus']),
    n('Menu', { label: 'Actions for this task' }, items),
  ])
  drawn = draw(n('Board', { label: 'Sprint' }, [n('Lane', { id: 'todo', title: 'To do' }, [card])]))
  const element = drawn.host.querySelector<HTMLElement>('[data-board-card="a"]')!
  // The footer shows the text alone: nothing of the menu is drawn in the card.
  expect(element.querySelectorAll('button')).toHaveLength(0)
  act(() => {
    element.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 10, clientY: 20 }))
  })
  expect(document.body.querySelector('[role="menu"]')?.getAttribute('aria-label')).toBe('Actions for this task')
  key(document.body.querySelector('[role="menu"]')!, 'Escape')
  expect(document.body.querySelector('[role="menu"]')).toBeNull()
  element.focus()
  key(element, 'F10', { shiftKey: true })
  expect(document.body.querySelector('[role="menu"]')).not.toBeNull()
  // Focus went into the menu; choosing an item hands it back to the card, once.
  itemNamed('Delete').focus()
  click(itemNamed('Delete'))
  await settle()
  expect(drawn.sent).toEqual([{ callback: 'delete', args: [] }])
  expect(document.activeElement).toBe(element)
})

test('a context menu is bounded to the window and scrolls, as the button’s menu is', () => {
  const many = Array.from({ length: 40 }, (_, index) =>
    n('MenuItem', { label: `Move to lane ${index + 1}`, onSelect: cb(`move-${index}`) }),
  )
  drawn = draw(
    n('List', {}, [n('ListItem', { title: 'Nightly build' }, [n('Menu', { label: 'Build actions' }, many)])]),
  )
  const row = drawn.host.querySelector<HTMLElement>('[data-components-row], [tabindex="0"]')!
  key(row, 'ContextMenu')
  const menu = document.body.querySelector<HTMLElement>('[role="menu"]')!
  expect(menu.style.maxHeight).toBe('calc(100vh - 12px)')
  expect(menu.style.overflowY).toBe('auto')
})

test('a list row with a context menu takes focus so the keyboard can open it', () => {
  drawn = draw(
    n('List', {}, [n('ListItem', { title: 'Nightly build' }, [n('Menu', { label: 'Build actions' }, items)])]),
  )
  const row = drawn.host.querySelector<HTMLElement>('[tabindex="0"]')!
  expect(row.tabIndex).toBe(0)
  key(row, 'ContextMenu')
  expect(document.body.querySelector('[role="menu"]')?.getAttribute('aria-label')).toBe('Build actions')
})

test('a row or card with a context menu names Shift+F10 and never claims that a press opens a menu', () => {
  drawn = draw(
    n('List', {}, [
      n('ListItem', { title: 'Nightly build' }, [n('Menu', { label: 'Build actions' }, items)]),
      n('ListItem', { title: 'Release build', onPress: cb('open') }, [n('Menu', { label: 'Release actions' }, items)]),
    ]),
  )
  // The row with only a menu is focusable, so it is the list item, and the li around it steps aside.
  const quiet = drawn.host.querySelector<HTMLElement>('[tabindex="0"]')!
  expect(quiet.getAttribute('role')).toBe('listitem')
  expect(quiet.parentElement?.getAttribute('role')).toBe('none')
  expect(quiet.getAttribute('aria-keyshortcuts')).toBe('Shift+F10')
  expect(quiet.hasAttribute('aria-haspopup')).toBe(false)
  // The pressable row is a button whose press does its own thing, so it names the shortcut alone.
  const pressable = drawn.host.querySelector<HTMLElement>('button')!
  expect(pressable.getAttribute('aria-keyshortcuts')).toBe('Shift+F10')
  expect(pressable.hasAttribute('aria-haspopup')).toBe(false)
  expect(pressable.closest('li')?.hasAttribute('role')).toBe(false)
  drawn.unmount()
  const card = (id: string, props: Record<string, unknown>) =>
    n('BoardCard', { id, title: `Task ${id}`, ...props }, [n('Menu', { label: `Actions for ${id}` }, items)])
  drawn = draw(
    n('Board', { label: 'Sprint' }, [
      n('Lane', { id: 'todo', title: 'To do' }, [card('a', {}), card('b', { onPress: cb('press') })]),
    ]),
  )
  for (const id of ['a', 'b']) {
    const element = drawn.host.querySelector<HTMLElement>(`[data-board-card="${id}"]`)!
    expect(element.tabIndex).toBe(0)
    expect(element.getAttribute('aria-keyshortcuts')).toBe('Shift+F10')
    expect(element.hasAttribute('aria-haspopup')).toBe(false)
  }
  expect(drawn.host.querySelector('[data-board-card="a"]')?.tagName).toBe('LI')
})

test('while the view is inert neither a button nor a card opens its menu', () => {
  drawn = draw(n('Menu', { label: 'Task actions' }, [n('Button', {}, ['More']), ...items]), { inert: true })
  const button = drawn.host.querySelector('button')!
  expect(button.disabled).toBe(true)
  click(button)
  expect(document.body.querySelector('[role="menu"]')).toBeNull()
})

test('a menu that is open when the view turns inert or its items run out is closed, and does not open again by itself', async () => {
  const withButton = (menuItems: unknown[]) =>
    n('Menu', { label: 'Task actions' }, [n('Button', {}, ['More']), ...menuItems])
  drawn = draw(withButton(items))
  click(drawn.host.querySelector('button')!)
  await settle()
  expect(document.body.querySelector('[role="menu"]')).not.toBeNull()
  drawn.draw(withButton(items), { inert: true })
  await settle()
  expect(document.body.querySelector('[role="menu"]')).toBeNull()
  drawn.draw(withButton(items))
  await settle()
  expect(document.body.querySelector('[role="menu"]')).toBeNull()
  // The same when its items run out and come back.
  click(drawn.host.querySelector('button')!)
  await settle()
  drawn.draw(withButton([]))
  await settle()
  drawn.draw(withButton(items))
  await settle()
  expect(document.body.querySelector('[role="menu"]')).toBeNull()

  drawn.unmount()
  const row = (menuItems: unknown[]) =>
    n('List', {}, [n('ListItem', { title: 'Nightly build' }, [n('Menu', { label: 'Build actions' }, menuItems)])])
  drawn = draw(row(items))
  key(drawn.host.querySelector<HTMLElement>('[tabindex="0"]')!, 'ContextMenu')
  expect(document.body.querySelector('[role="menu"]')).not.toBeNull()
  drawn.draw(row(items), { inert: true })
  drawn.draw(row(items))
  expect(document.body.querySelector('[role="menu"]')).toBeNull()
  key(drawn.host.querySelector<HTMLElement>('[tabindex="0"]')!, 'ContextMenu')
  drawn.draw(row([]))
  drawn.draw(row(items))
  expect(document.body.querySelector('[role="menu"]')).toBeNull()
})
