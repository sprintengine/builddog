// @vitest-environment jsdom
import React, { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'

import { useWorkspaceStore } from '../../store/workspaceStore'
import { DogSidebarButton } from './DogSidebarButton'

// Dog's button selects his chat once it is open, as a click on its row does,
// so that New chat does not stay in front of him.

const opened = vi.hoisted(() => ({ layer: 'w-dog' as string | null }))
vi.mock('../../studio/dogChat', () => ({
  windowOpensDog: async () => true,
  openDogChat: async () => opened.layer,
  tellStudioDogIs: () => undefined,
}))

let root: Root
let host: HTMLDivElement

beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
  useWorkspaceStore.setState((state) => {
    state.appSettings.appearance.dog = true
  })
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
})
afterEach(async () => {
  await act(async () => root.unmount())
  host.remove()
})

async function press(onSelect: (layerId: string) => void) {
  await act(async () => root.render(<DogSidebarButton onSelect={onSelect} />))
  const button = host.querySelector<HTMLButtonElement>('button[aria-label="Open Dog chat"]')
  expect(button).not.toBeNull()
  await act(async () => button!.click())
}

test('his chat is selected once it opens, which puts New chat away', async () => {
  const onSelect = vi.fn()
  opened.layer = 'w-dog'
  await press(onSelect)
  expect(onSelect).toHaveBeenCalledWith('w-dog')
})

test('a chat that did not open here is not selected', async () => {
  const onSelect = vi.fn()
  opened.layer = null
  await press(onSelect)
  expect(onSelect).not.toHaveBeenCalled()
})
