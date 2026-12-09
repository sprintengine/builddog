// @vitest-environment jsdom
import React, { act } from 'react'
import { createRoot } from 'react-dom/client'
import { expect, test } from 'vitest'

import { APP_RAIL_WIDTH, AppRail, TRAFFIC_LIGHT_RESERVE, trafficLightOverhang } from './AppRail'

// The rail stands on the conversation's ground (owner ruling 2026-12-09), so it
// keeps its own measure in every state: the macOS traffic lights run past its
// edge onto the same ground, and the strip beside it insets for the rest.
const mac = { isMac: true, isFullScreen: false }

test('on a windowed Mac, the strip beside the rail insets for what the traffic lights run past it', () => {
  expect(trafficLightOverhang(mac)).toBe(TRAFFIC_LIGHT_RESERVE - APP_RAIL_WIDTH)
})

test('in fullscreen or off macOS there are no lights to clear', () => {
  expect(trafficLightOverhang({ ...mac, isFullScreen: true })).toBe(0)
  expect(trafficLightOverhang({ ...mac, isMac: false })).toBe(0)
})

async function renderRail(besideChat: boolean) {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  ;(window as unknown as { api: unknown }).api = {}
  const host = document.createElement('div')
  document.body.append(host)
  const root = createRoot(host)
  await act(async () =>
    root.render(
      <AppRail
        section="home"
        onSelectSection={() => undefined}
        surfaces={[]}
        activeGlobalSurface={null}
        onOpenSurface={() => undefined}
        besideChat={besideChat}
      />,
    ),
  )
  const rail = () => host.querySelector<HTMLElement>('nav[aria-label="App rail"]')!
  return {
    rail,
    unmount: async () => {
      await act(async () => root.unmount())
      host.remove()
    },
  }
}

test('beside the chat list, the rail takes the chat list’s ground and is made of the frost with it', async () => {
  const { rail, unmount } = await renderRail(false)
  expect(rail().style.width).toBe(`${APP_RAIL_WIDTH}px`)
  expect(rail().className).toContain('bg-[color:var(--rail-ground)]')
  expect(rail().style.getPropertyValue('--rail-ground')).toBe('var(--bg-side-canvas)')
  expect(rail().className).toContain('window-chrome')
  expect(rail().className).not.toContain('pr-[var(--shell-card-gap)]')
  await unmount()
})

test('with the chat list hidden, the rail takes the chat’s ground, and paints the card gap with it', async () => {
  const { rail, unmount } = await renderRail(true)
  expect(rail().style.getPropertyValue('--rail-ground')).toBe('var(--agent-surface)')
  // An opaque ground under every material: its squares keep the opaque fills.
  expect(rail().className).not.toContain('window-chrome')
  expect(rail().getAttribute('style')).toContain(`calc(${APP_RAIL_WIDTH}px + var(--shell-card-gap))`)
  expect(rail().className).toContain('pr-[var(--shell-card-gap)]')
  expect(rail().className).not.toContain('bg-clip-content')
  await unmount()
})
