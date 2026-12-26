// @vitest-environment jsdom
import React, { act, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { expect, test } from 'vitest'

import { useActiveRowInView } from './useActiveRowInView'

test('the list scrolls after the keyboard moves the row, never after the pointer does', async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
  const scrolled: Array<number | null> = []
  let list: { key: (row: number | null) => void; point: (row: number) => void; rows: (rows: string) => void }
  function List() {
    const [active, setActive] = useState<number | null>(0)
    const [rows, setRows] = useState('a')
    const pointedAt = useActiveRowInView(active, () => scrolled.push(active), rows)
    list = {
      key: setActive,
      point: (row) => {
        pointedAt(row)
        setActive(row)
      },
      rows: setRows,
    }
    return null
  }
  const root = createRoot(document.createElement('div'))
  await act(async () => root.render(<List />))
  expect(scrolled.splice(0)).toEqual([0])
  await act(async () => list.point(5))
  await act(async () => list.rows('b'))
  expect(scrolled).toEqual([])
  await act(async () => list.key(6))
  await act(async () => list.key(5))
  await act(async () => list.rows('c'))
  expect(scrolled.splice(0)).toEqual([6, 5, 5])
  await act(async () => list.key(null))
  expect(scrolled).toEqual([])
  await act(async () => root.unmount())
})
