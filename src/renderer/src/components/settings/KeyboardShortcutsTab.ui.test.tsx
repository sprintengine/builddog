// @vitest-environment jsdom
//
// Settings ▸ Shortcuts asks before it takes a key from another command, and
// keeps a command's other keys when one of them changes.
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, test } from 'vitest'
import { isShortcutRecorderTarget } from '../../commands/keyTargetGate'
import { useWorkspaceStore } from '../../store/workspaceStore'
import { ConfirmDialogProvider } from '../ui/ConfirmDialog'
import { KeyboardShortcutsTab } from './KeyboardShortcutsTab'

let host: HTMLDivElement
let root: Root
const keybindings = () => useWorkspaceStore.getState().appSettings.keybindings
const button = (name: string | RegExp): HTMLButtonElement => {
  const found = [...host.querySelectorAll('button')].find((each) => {
    const own = each.getAttribute('aria-label') ?? each.textContent ?? ''
    return typeof name === 'string' ? own === name : name.test(own)
  })
  if (!found) throw new Error(`no button ${name}`)
  return found
}
const press = (name: string | RegExp) => act(async () => button(name).click())
const record = async (name: string | RegExp, key: KeyboardEventInit) => {
  await press(name)
  await act(async () => {
    button(/^Recording/).dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...key }))
  })
}

beforeEach(async () => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  useWorkspaceStore.getState().resetAllKeybindings()
  host = document.body.appendChild(document.createElement('div'))
  root = createRoot(host)
  await act(async () =>
    root.render(
      <ConfirmDialogProvider>
        <KeyboardShortcutsTab />
      </ConfirmDialogProvider>,
    ),
  )
})
afterEach(async () => {
  await act(async () => root.unmount())
  host.remove()
})

test('a key that another command holds is asked about, and Replace moves it', async () => {
  await record('Change the Open settings shortcut', { key: 'k', ctrlKey: true })

  expect(keybindings().overrides['app.settings.open']).toBeUndefined()
  expect(host.querySelector('[role="alert"]')?.textContent).toContain('is used by')

  await press('Cancel')
  expect(host.querySelector('[role="alert"]')).toBeNull()
  expect(keybindings().overrides['app.settings.open']).toBeUndefined()

  await record('Change the Open settings shortcut', { key: 'k', ctrlKey: true })
  await press('Replace')
  expect(keybindings().overrides['app.settings.open']).toEqual(['primary+k'])
  expect(keybindings().disabled['commandPalette.open']).toBe(true)
})

test('another key joins the ones a command has, and a new one replaces only the pressed one', async () => {
  await record('Add another shortcut for Open settings', { key: 'F9' })
  const [first] = keybindings().overrides['app.settings.open']
  expect(keybindings().overrides['app.settings.open']).toEqual([first, 'f9'])

  await record(/^Change F9 for Open settings$/, { key: 'F10' })
  expect(keybindings().overrides['app.settings.open']).toEqual([first, 'f10'])
})

test('the window lets go of the keys only while a row records', async () => {
  expect(isShortcutRecorderTarget(button('Change the Open settings shortcut'))).toBe(false)
  await press('Change the Open settings shortcut')
  expect(isShortcutRecorderTarget(button(/^Recording/))).toBe(true)
})
