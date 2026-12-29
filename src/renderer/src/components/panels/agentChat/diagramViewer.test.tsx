// @vitest-environment jsdom
import React, { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, test } from 'vitest'

import { DiagramViewer } from './diagramViewer'

// What a trackpad pinch and a wheel with the control key held do to the zoom.

let root: Root
let host: HTMLElement

beforeEach(async () => {
  Object.assign(globalThis, {
    IS_REACT_ACT_ENVIRONMENT: true,
    ResizeObserver: class {
      observe() {}
      disconnect() {}
    },
  })
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
  await act(async () =>
    root.render(<DiagramViewer source="graph LR" svg='<svg viewBox="0 0 100 100"></svg>' onClose={() => undefined} />),
  )
})

afterEach(async () => {
  await act(async () => root.unmount())
  host.remove()
})

const zoom = () => document.querySelector('[data-zoom]')!.getAttribute('data-zoom')
const wheel = (...deltas: number[]) =>
  act(async () => {
    for (const deltaY of deltas)
      document
        .querySelector('[data-diagram-viewer]')!
        .dispatchEvent(new WheelEvent('wheel', { deltaY, ctrlKey: true, cancelable: true }))
  })

test('a pinch, which arrives as many small wheel events, zooms by how far it went and not by how many there were', async () => {
  expect(zoom()).toBe('100%')
  await wheel(-3, -3, -3)
  expect(zoom()).toBe('100%')
  await wheel(-6, -6, -6)
  expect(zoom()).toBe('125%')
})

test('a notch of a mouse wheel is one step, either way', async () => {
  await wheel(-100)
  expect(zoom()).toBe('125%')
  await wheel(100)
  expect(zoom()).toBe('100%')
})
