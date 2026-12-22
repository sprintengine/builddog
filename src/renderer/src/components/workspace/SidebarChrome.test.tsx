// @vitest-environment jsdom
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { expect, test, vi } from 'vitest'

import { APP_RAIL_WIDTH, TRAFFIC_LIGHT_RESERVE } from './AppRail'
import { SidebarChrome } from './SidebarChrome'

async function renderChrome(revealed: boolean) {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
  const onToggleSidebar = vi.fn()
  await act(async () =>
    root.render(
      <SidebarChrome
        isMac={false}
        isFullScreen={false}
        onToggleSidebar={onToggleSidebar}
        onNavigateBack={() => undefined}
        onNavigateForward={() => undefined}
        revealed={revealed}
      />,
    ),
  )
  return { host, onToggleSidebar, unmount: () => act(async () => root.unmount()) }
}

test('the expanded sidebar offers to collapse, and says it is open', async () => {
  const { host, unmount } = await renderChrome(false)
  const toggle = host.querySelector('[aria-label="Collapse sidebar"]')
  expect(toggle?.getAttribute('aria-pressed')).toBe('true')
  await unmount()
})

test('a collapsed sidebar shown at the edge offers to stay open, through the same toggle', async () => {
  const { host, onToggleSidebar, unmount } = await renderChrome(true)
  expect(host.querySelector('[aria-label="Collapse sidebar"]')).toBeNull()
  const toggle = host.querySelector<HTMLElement>('[aria-label="Keep sidebar open"]')
  expect(toggle?.getAttribute('aria-pressed')).toBe('false')
  await act(async () => toggle?.click())
  expect(onToggleSidebar).toHaveBeenCalledTimes(1)
  await unmount()
})

async function renderMacChrome(isFullScreen: boolean) {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
  await act(async () =>
    root.render(
      <SidebarChrome
        isMac
        isFullScreen={isFullScreen}
        onToggleSidebar={() => undefined}
        onNavigateBack={() => undefined}
        onNavigateForward={() => undefined}
      />,
    ),
  )
  const reserve = () => host.querySelector<HTMLElement>('.chrome-bar > [aria-hidden="true"]')
  return { host, reserve, unmount: () => act(async () => root.unmount()) }
}

test('beside the rail, the row insets for what the traffic lights run past it', async () => {
  const { reserve, unmount } = await renderMacChrome(false)
  expect(reserve()?.style.width).toBe(`${TRAFFIC_LIGHT_RESERVE - APP_RAIL_WIDTH}px`)
  await unmount()
})

test('in fullscreen the traffic lights are hidden, and the row needs no inset', async () => {
  const { reserve, unmount } = await renderMacChrome(true)
  expect(reserve()).toBe(null)
  await unmount()
})

test('the collapse control stands first, beside the traffic lights, and search is not here', async () => {
  const { host, unmount } = await renderMacChrome(false)
  const labels = [...host.querySelectorAll('button')].map((b) => b.getAttribute('aria-label'))
  expect(labels).toEqual(['Collapse sidebar', 'Back', 'Forward'])
  await unmount()
})

test('where the sidebar cannot be hidden, only Back and Forward are offered', async () => {
  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
  await act(async () =>
    root.render(
      <SidebarChrome isMac isFullScreen onNavigateBack={() => undefined} onNavigateForward={() => undefined} />,
    ),
  )
  const labels = [...host.querySelectorAll('button')].map((b) => b.getAttribute('aria-label'))
  expect(labels).toEqual(['Back', 'Forward'])
  await act(async () => root.unmount())
})
