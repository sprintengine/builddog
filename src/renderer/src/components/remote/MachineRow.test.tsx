// @vitest-environment jsdom
import React, { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, test } from 'vitest'

import type { MachineMarkSetting, MachineMarkSettings } from '../../../../shared/machine-identity'
import type { TailnetMachine } from '../../../../shared/tailnet-machines'
import { useWorkspaceStore } from '../../store/workspaceStore'
import { MachineList, MachineRow, machineRowNameRef } from './MachineRow'

// Settings › Remote: a paired desktop's name is its own field. Enter or
// leaving the field saves, Escape cancels, and an empty name gives the machine
// its own name back. This device is named the same way, for the owner's other
// devices to show. A phone and a machine that is not paired keep the names they
// have.

let root: Root
let host: HTMLDivElement
let written: Array<[string, MachineMarkSetting | null]>

function setMarks(marks: MachineMarkSettings): void {
  useWorkspaceStore.setState((state) => ({ appSettings: { ...state.appSettings, machineMarks: marks } }))
}

beforeEach(() => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
  written = []
  setMarks({})
  useWorkspaceStore.setState({
    setMachineMark: (id: string, mark: MachineMarkSetting | null) => {
      written.push([id, mark])
      const marks = { ...useWorkspaceStore.getState().appSettings.machineMarks }
      if (mark) marks[id] = mark
      else delete marks[id]
      setMarks(marks)
    },
  } as never)
})

afterEach(() => {
  act(() => root.unmount())
  host.remove()
})

const machine = (over: Partial<TailnetMachine>): TailnetMachine => ({
  key: 'mac-mini.tail1234.ts.net',
  name: 'mac-mini',
  os: 'macOS',
  isSelf: false,
  online: true,
  studio: true,
  live: true,
  lastSeenAt: null,
  inbound: null,
  outbound: { connectionId: 'c1', scopes: [] },
  ...over,
})

function draw(row: TailnetMachine): void {
  const nothing = (): void => {}
  act(() =>
    root.render(
      <MachineList>
        <MachineRow machine={row} now={0} onPair={nothing} onRevoke={nothing} onGrant={nothing} onOperate={nothing} />
      </MachineList>,
    ),
  )
}

const field = (): HTMLInputElement => host.querySelector<HTMLInputElement>('[data-machine-name-field]')!

function type(value: string): void {
  const input = field()
  act(() => {
    input.focus()
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value)
    input.dispatchEvent(new Event('input', { bubbles: true }))
  })
}

function press(key: string): void {
  act(() => {
    field().dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }))
  })
}

test('Enter saves the name, under the key every other surface reads, and the host name stays under it', () => {
  draw(machine({}))
  expect(field().value).toBe('mac-mini')
  expect(field().getAttribute('aria-label')).toBe('Name for mac-mini')
  expect(host.querySelector('[data-machine-host-name]')).toBeNull()
  type('  Office Mac ')
  press('Enter')
  expect(written).toEqual([['tailnet:mac-mini', { name: 'Office Mac' }]])
  expect(field().value).toBe('Office Mac')
  expect(host.querySelector('[data-machine-host-name]')?.textContent).toBe('mac-mini')
  expect(host.querySelectorAll('button').length).toBe(2)
})

test('leaving the field saves, and keeps the kind and the colour the person chose', () => {
  setMarks({ 'tailnet:mac-mini': { kind: 'tower', colour: 'red' } })
  draw(machine({}))
  type('Office Mac')
  act(() => field().blur())
  expect(written).toEqual([['tailnet:mac-mini', { kind: 'tower', colour: 'red', name: 'Office Mac' }]])
})

test('Escape cancels: nothing is written and the name is as it was', () => {
  setMarks({ 'tailnet:mac-mini': { name: 'Office Mac' } })
  draw(machine({}))
  type('Something else')
  press('Escape')
  expect(written).toEqual([])
  expect(field().value).toBe('Office Mac')
})

test('an empty name goes back to the machine’s own name', () => {
  setMarks({ 'tailnet:mac-mini': { name: 'Office Mac' } })
  draw(machine({}))
  type('   ')
  press('Enter')
  expect(written).toEqual([['tailnet:mac-mini', null]])
  expect(field().value).toBe('mac-mini')
  expect(host.querySelector('[data-machine-host-name]')).toBeNull()
})

test('this device is named on its own row, under the key that the owner’s other devices are told', () => {
  draw(machine({ isSelf: true, outbound: null }))
  expect(field().value).toBe('mac-mini')
  type('Studio Mac')
  press('Enter')
  expect(written).toEqual([['local', { name: 'Studio Mac' }]])
  expect(field().value).toBe('Studio Mac')
  expect(host.querySelector('[data-machine-host-name]')?.textContent).toBe('mac-mini')
})

test('a phone and a machine that is not paired cannot be renamed', () => {
  expect(machineRowNameRef(machine({}))).toEqual({ kind: 'paired', name: 'mac-mini.tail1234.ts.net' })
  const phone = machine({
    key: 'android-phone',
    name: 'android-phone',
    outbound: null,
    inbound: { devices: [], nodes: [], scopes: [] },
  })
  expect(machineRowNameRef(phone)).toBeNull()
  expect(machineRowNameRef(machine({ outbound: null }))).toBeNull()
  draw(phone)
  expect(host.querySelector('[data-machine-name-field]')).toBeNull()
  expect(host.textContent).toContain('android-phone')
})

test('a device that another machine introduced says which machine did', () => {
  draw(machine({ inbound: { devices: [], nodes: [], scopes: ['machine:operate'], introducedBy: 'desk' } }))
  expect(host.textContent).toContain('Introduced by desk')
  draw(machine({ inbound: { devices: [], nodes: [], scopes: ['machine:operate'] } }))
  expect(host.textContent).not.toContain('Introduced by')
})

test('a machine that is on but cannot be paired says why, with no "now" after it', () => {
  const row = { live: false, studio: false, outbound: null, lastSeenAt: '1969-12-31T23:59:59Z' }
  draw(machine(row))
  expect(host.textContent).toContain('Turn on Remote access on that machine')
  expect(host.textContent).not.toMatch(/now/u)
  draw(machine({ ...row, online: false }))
  expect(host.textContent).toMatch(/now/u)
})
