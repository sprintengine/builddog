// @vitest-environment jsdom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, test } from 'vitest'

import { useLaneSendRefusal } from './laneSendRefusal'

let root: Root
let host: HTMLDivElement
let seen: [string | null, (why: string | null) => void]

function Probe({ laneId }: { laneId: string }) {
  seen = useLaneSendRefusal(laneId)
  return null
}

beforeEach(() => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  host = document.createElement('div')
  root = createRoot(host)
})

afterEach(() => {
  act(() => root.unmount())
})

test("a refused message is said only for its own agent's box", () => {
  act(() => root.render(<Probe laneId="toolu_a" />))
  act(() => seen[1]('mac-mini is offline.'))
  expect(seen[0]).toBe('mac-mini is offline.')
  act(() => root.render(<Probe laneId="toolu_b" />))
  expect(seen[0]).toBeNull()
})
