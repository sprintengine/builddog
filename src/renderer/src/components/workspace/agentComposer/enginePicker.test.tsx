// @vitest-environment jsdom
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, expect, test, vi } from 'vitest'

import { EnginePickerChip } from './enginePicker'

let root: Root | null = null
const cleanup = () => {
  act(() => root?.unmount())
  root = null
  document.body.replaceChildren()
}
afterEach(cleanup)
;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

const fastSwitch = () =>
  [...document.querySelectorAll<HTMLButtonElement>('button[aria-pressed]')].find(
    (button) => button.textContent === 'Fast',
  ) ?? null

const options = [
  {
    value: 'codex',
    label: 'Codex',
    modelSelection: {
      allowCustomId: false,
      options: [
        { id: 'quick', label: 'Quick', fastMode: true as const },
        { id: 'plain', label: 'Plain' },
      ],
    },
  },
]

function picker(model: string | undefined, fast?: { on: boolean; onChange: (on: boolean) => void }) {
  const host = document.body.appendChild(document.createElement('div'))
  root = createRoot(host)
  act(() =>
    root!.render(
      <EnginePickerChip
        cli="codex"
        options={options}
        model={model}
        reasoning={undefined}
        open
        onOpenChange={() => {}}
        onSelectCli={() => {}}
        onSelectModel={() => {}}
        onSelectReasoning={() => {}}
        permissions={() => null}
        {...(fast ? { fast } : {})}
      />,
    ),
  )
}

test('Fast is a switch beside the effort, which says that it can cost extra', () => {
  const onChange = vi.fn()
  picker('quick', { on: false, onChange })
  const fast = fastSwitch()!
  expect(fast.getAttribute('aria-pressed')).toBe('false')
  expect(fast.getAttribute('aria-description')).toMatch(/can cost extra/)
  act(() => fast.click())
  expect(onChange).toHaveBeenCalledExactlyOnceWith(true)
})

test('a model with no faster speed, and a host that keeps none, show no switch', () => {
  picker('plain', { on: false, onChange: () => {} })
  expect(fastSwitch()).toBeNull()
  cleanup()
  picker(undefined, { on: false, onChange: () => {} })
  expect(fastSwitch()).toBeNull()
  cleanup()
  picker('quick')
  expect(fastSwitch()).toBeNull()
})
