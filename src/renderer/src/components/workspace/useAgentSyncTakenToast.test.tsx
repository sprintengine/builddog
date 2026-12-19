// @vitest-environment jsdom
import assert from 'node:assert/strict'

import { act, type ReactNode } from 'react'
import { createRoot } from 'react-dom/client'
import { afterEach, test } from 'vitest'

import { machineIdOf } from '../../../../shared/machine-identity'
import { useToastStore } from '../../store/toastStore'
import { useWorkspaceStore } from '../../store/workspaceStore'
import { showAgentSyncTakenToast } from './useAgentSyncTakenToast'

;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

afterEach(() => {
  useToastStore.setState({ toasts: [] })
  document.body.innerHTML = ''
})

const file = (name: string) => ({ path: `/Users/dev/.builddog/agents/${name}`, name })

/** The toast's list, drawn, with the links it holds. */
function drawn(content: ReactNode): HTMLElement {
  const host = document.createElement('div')
  document.body.appendChild(host)
  act(() => createRoot(host).render(<>{content}</>))
  return host
}

test('one file: the title names it and the machine, and its link opens it', () => {
  const opened: string[] = []
  showAgentSyncTakenToast({ machineName: 'mac-mini', files: [file('claude/CLAUDE.md')] }, (path) => opened.push(path))
  const toasts = useToastStore.getState().toasts
  assert.equal(toasts.length, 1)
  assert.equal(toasts[0]!.title, 'Your CLAUDE.md was updated from mac-mini')
  const host = drawn(toasts[0]!.content)
  const links = [...host.querySelectorAll('button')]
  assert.deepEqual(
    links.map((link) => link.textContent),
    ['claude/CLAUDE.md'],
  )
  act(() => links[0]!.click())
  assert.deepEqual(opened, ['/Users/dev/.builddog/agents/claude/CLAUDE.md'])
})

test('several files: one toast that counts them and lists each, and says how many more past the list', () => {
  const names = ['claude/CLAUDE.md', 'claude/settings.json', 'claude/skills/review/SKILL.md']
  showAgentSyncTakenToast({ machineName: 'build-box', files: names.map(file) }, () => undefined)
  const toast = useToastStore.getState().toasts[0]!
  assert.equal(useToastStore.getState().toasts.length, 1)
  assert.equal(toast.title, '3 agent files were updated from build-box')
  assert.deepEqual(
    [...drawn(toast.content).querySelectorAll('button')].map((link) => link.textContent),
    names,
  )

  useToastStore.setState({ toasts: [] })
  const many = Array.from({ length: 8 }, (_, index) => `claude/commands/c${index}.md`)
  showAgentSyncTakenToast({ machineName: 'build-box', files: many.map(file) }, () => undefined)
  const host = drawn(useToastStore.getState().toasts[0]!.content)
  assert.equal(host.querySelectorAll('button').length, 5)
  assert.match(host.textContent ?? '', /and 3 more files/)
})

test('the machine is called by the name that the owner gave it', () => {
  const id = machineIdOf({ kind: 'paired', name: 'mac-mini' })!
  const { appSettings } = useWorkspaceStore.getState()
  useWorkspaceStore.setState({ appSettings: { ...appSettings, machineMarks: { [id]: { name: 'Studio' } } } })
  showAgentSyncTakenToast({ machineName: 'mac-mini', files: [file('claude/CLAUDE.md')] }, () => undefined)
  useWorkspaceStore.setState({ appSettings })
  assert.equal(useToastStore.getState().toasts[0]!.title, 'Your CLAUDE.md was updated from Studio')
})

test('a sync that changed no file shows nothing', () => {
  showAgentSyncTakenToast({ machineName: 'mac-mini', files: [] }, () => undefined)
  assert.equal(useToastStore.getState().toasts.length, 0)
})

test('a machine that joined and took the setup that the others share says so, and says that its own copy was kept', () => {
  showAgentSyncTakenToast(
    { machineName: 'mac-mini', files: [file('claude/CLAUDE.md'), file('claude/settings.json')], kept: true },
    () => undefined,
  )
  const toast = useToastStore.getState().toasts[0]!
  assert.equal(toast.title, 'Took the agent setup from mac-mini')
  assert.equal(toast.description, "Your own copy is kept in BuildDog's data folder, in agent-sync-replaced.")
  assert.equal(drawn(toast.content).querySelectorAll('button').length, 2)
})
