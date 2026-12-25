// @vitest-environment jsdom
//
// How many rows the model list draws when the highlight moves. A provider such
// as OpenCode can list hundreds of models, all in one list.
import React, { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'

// A row draws its provider's icon once, so the icons count the rows drawn. The
// rail draws one more, for its one provider.
const drawn = vi.hoisted(() => ({ icons: 0 }))
vi.mock('../CliIcon', () => ({
  default: () => {
    drawn.icons++
    return null
  },
}))
const RAIL_ICONS = 1

import { CliModelPopoverSurface } from './CliModelPicker'

type SurfaceProps = Parameters<typeof CliModelPopoverSurface>[0]
const cli = 'opencode' as SurfaceProps['currentCli']
const options: SurfaceProps['options'] = [
  {
    value: cli,
    label: 'OpenCode',
    modelSelection: {
      options: Array.from({ length: 60 }, (_, index) => ({ id: `acme/model-${index}`, label: `Model ${index}` })),
      allowCustomId: true,
    },
  },
]
const effectiveModelFor = () => undefined

let root: Root
let host: HTMLDivElement
const onSelectModel = vi.fn()

beforeEach(async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
  onSelectModel.mockClear()
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
  await act(async () =>
    root.render(
      <CliModelPopoverSurface
        ariaLabel="Model"
        options={options}
        currentCli={cli}
        effectiveModelFor={effectiveModelFor}
        onSelectCli={() => {}}
        onSelectModel={onSelectModel}
      />,
    ),
  )
})
afterEach(async () => {
  await act(async () => root.unmount())
  host.remove()
})

const rows = () => [...host.querySelectorAll<HTMLElement>('[data-model-row="true"]')]
const active = () => rows().findIndex((row) => row.dataset.active === 'true')
async function key(value: string) {
  await act(async () => {
    host
      .querySelector('input')!
      .dispatchEvent(new KeyboardEvent('keydown', { key: value, bubbles: true, cancelable: true }))
  })
}

test('an arrow key draws the row it left and the row it reached, and no other', async () => {
  expect(rows()).toHaveLength(61)
  drawn.icons = 0
  await key('ArrowDown')
  expect(active()).toBe(1)
  expect(drawn.icons - RAIL_ICONS).toBe(2)
})

test('Enter and a click choose the row they are on after the highlight has moved', async () => {
  await key('ArrowDown')
  await key('ArrowDown')
  await key('Enter')
  expect(onSelectModel).toHaveBeenLastCalledWith(cli, 'acme/model-1')
  await act(async () => rows()[5]!.click())
  expect(onSelectModel).toHaveBeenLastCalledWith(cli, 'acme/model-4')
})
