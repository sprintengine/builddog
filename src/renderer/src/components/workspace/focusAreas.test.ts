// @vitest-environment jsdom
import { beforeEach, expect, test } from 'vitest'

import { moveFocusToAdjacentArea } from './focusAreas'

function draw({ sidebar = true, pane = true, newChat = false, paneMaximised = false } = {}): void {
  document.body.innerHTML = `
    <aside data-focus-area="sidebar" ${sidebar ? '' : 'inert'}>
      <button id="new-chat-button">New chat</button>
      <div data-workspace-tree>
        <div role="treeitem" id="row-a" tabindex="-1" data-workspace-id="a"></div>
        <div role="treeitem" id="row-b" tabindex="0" aria-current="true" data-workspace-id="b"></div>
      </div>
    </aside>
    <div data-focus-area="chat" ${paneMaximised ? 'data-focus-area-covered' : ''}>
      <div ${newChat ? 'aria-hidden="true"' : ''}>
        <div data-chat-pane>
          <div id="transcript" tabindex="0"></div>
          <div data-composer-field><div id="composer" contenteditable="true"></div></div>
        </div>
      </div>
      ${
        newChat
          ? `<div data-new-chat-door><div data-composer-field><div id="new-chat" contenteditable="true"></div></div></div>`
          : ''
      }
    </div>
    <div ${pane ? '' : 'inert'}>
      <section data-focus-area="pane">
        <div role="tab" aria-selected="true" tabindex="0" id="pane-tab"></div>
        <div data-pane-body><div class="xterm"><textarea class="xterm-helper-textarea" id="terminal"></textarea></div></div>
      </section>
    </div>
  `
}

const focused = (): string | undefined => (document.activeElement as HTMLElement | null)?.id

beforeEach(() => draw())

test('F6 goes from the sidebar to the chat to the pane and round, landing on what each is for', () => {
  document.getElementById('row-a')?.focus()
  expect(moveFocusToAdjacentArea(1)).toBe(true)
  expect(focused()).toBe('composer')
  expect(moveFocusToAdjacentArea(1)).toBe(true)
  expect(focused()).toBe('terminal')
  expect(moveFocusToAdjacentArea(1)).toBe(true)
  // The sidebar's own tab stop, not the first row and not its buttons.
  expect(focused()).toBe('row-b')
})

test('Shift+F6 goes the other way and wraps', () => {
  document.getElementById('composer')?.focus()
  expect(moveFocusToAdjacentArea(-1)).toBe(true)
  expect(focused()).toBe('row-b')
  expect(moveFocusToAdjacentArea(-1)).toBe(true)
  expect(focused()).toBe('terminal')
})

test('an area that is not shown is skipped', () => {
  draw({ sidebar: false, pane: false })
  document.getElementById('transcript')?.focus()
  // Only the chat is shown: there is nowhere else to go.
  expect(moveFocusToAdjacentArea(1)).toBe(false)
  expect(focused()).toBe('transcript')
  draw({ pane: false })
  document.getElementById('composer')?.focus()
  expect(moveFocusToAdjacentArea(1)).toBe(true)
  expect(focused()).toBe('row-b')
})

test('a maximised pane covers the chat, so Shift+F6 from the pane goes to the sidebar', () => {
  draw({ paneMaximised: true })
  document.getElementById('terminal')!.focus()
  expect(moveFocusToAdjacentArea(-1)).toBe(true)
  expect(focused()).toBe('row-b')
  expect(moveFocusToAdjacentArea(1)).toBe(true)
  expect(focused()).toBe('terminal')
})

test('New chat in front takes the keyboard in its own message box', () => {
  draw({ newChat: true })
  document.getElementById('row-b')?.focus()
  expect(moveFocusToAdjacentArea(1)).toBe(true)
  expect(focused()).toBe('new-chat')
})

test('from outside every area, F6 starts at the sidebar and Shift+F6 at the pane', () => {
  ;(document.activeElement as HTMLElement | null)?.blur()
  expect(moveFocusToAdjacentArea(1)).toBe(true)
  expect(focused()).toBe('row-b')
  ;(document.activeElement as HTMLElement | null)?.blur()
  expect(moveFocusToAdjacentArea(-1)).toBe(true)
  expect(focused()).toBe('terminal')
})
