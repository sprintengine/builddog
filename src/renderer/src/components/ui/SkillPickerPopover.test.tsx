// @vitest-environment jsdom
import React, { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import type { WorkspaceSkill } from '../../../../shared/electron-api'
import { InlineSkillPicker } from './SkillPickerPopover'
vi.mock('../../studio/agentSkills', () => import('../../studio/agentSkills.double'))

let root: Root
let host: HTMLDivElement
const onPick = vi.fn()

function skill(id: string): WorkspaceSkill {
  return { id, name: id, source: 'custom', harnesses: [], installState: 'installed' } as WorkspaceSkill
}

beforeEach(() => {
  vi.clearAllMocks()
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true })
  HTMLElement.prototype.scrollIntoView = vi.fn()
  host = document.createElement('div')
  document.body.append(host)
  root = createRoot(host)
})
afterEach(async () => {
  await act(async () => root.unmount())
  host.remove()
})

/** A machine with one skill installed for every project and one source holding two more. */
function machineWithSources() {
  const workspaceSkillsList = vi.fn(async () => ({ ok: true, skills: [skill('teach')] }))
  const skillsInstall = vi.fn(async () => ({
    ok: true,
    dirName: 'grill-me',
    harnesses: ['claude'],
    paths: [],
    fileCount: 1,
    scope: 'global',
  }))
  Object.assign(window, {
    api: {
      workspaceSkillsList,
      skillsInstall,
      skillsListSources: async () => ({
        ok: true,
        sources: [{ id: 'github:mattpocock/skills', kind: 'github', scannedAt: '2026-10-17T00:00:00.000Z' }],
      }),
      skillsGetScan: async () => ({
        ok: true,
        scan: {
          skills: [
            // Already installed: offered once, as installed, never again as available.
            { id: 'skills/teach', name: 'teach', description: 'Teach a concept', files: [] },
            { id: 'skills/grill-me', name: 'grill-me', description: 'Interview me about a plan', files: [] },
          ],
        },
      }),
    },
  })
  return { workspaceSkillsList, skillsInstall }
}

test('the type-ahead carries no key legend and no count', async () => {
  machineWithSources()
  const composer = document.createElement('div')
  composer.style.position = 'relative'
  host.append(composer)
  await act(async () => root.render(<InlineSkillPicker workspaceRoot={null} query="" onPick={onPick} />))
  // The installed skill, and the row that opens the rest.
  expect(document.querySelectorAll('[data-skill-row]')).toHaveLength(2)
  expect(document.body.textContent).not.toMatch(/choose|esc dismiss|of \d+ skills/)
})

const rows = () => [...document.querySelectorAll<HTMLElement>('[data-skill-row]')].map((each) => each.dataset.skillRow)

test('commands lead, and what could be installed waits until it is asked for', async () => {
  machineWithSources()
  const run = vi.fn()
  const commands = [{ name: 'schedule', description: 'Run it later', run }]
  const draw = (query: string) =>
    act(async () =>
      root.render(<InlineSkillPicker workspaceRoot={null} query={query} commands={commands} onPick={onPick} />),
    )
  await draw('')
  expect(rows()).toEqual(['/schedule', 'teach', 'browse'])
  await act(async () => document.querySelector<HTMLElement>('[data-skill-row="/schedule"]')!.click())
  expect(run).toHaveBeenCalled()
  await act(async () => document.querySelector<HTMLElement>('[data-skill-row="browse"]')!.click())
  expect(rows()).toEqual(['/schedule', 'teach', 'grill-me'])
})

test('a name that only a source has is found, and nothing says that there are no skills while it is read', async () => {
  machineWithSources()
  const api = (window as unknown as { api: Record<string, unknown> }).api
  const read = api.skillsGetScan as () => Promise<unknown>
  let answer = () => {}
  api.skillsGetScan = () => new Promise((resolve) => (answer = () => void read().then(resolve)))
  api.workspaceSkillsList = async () => ({ ok: true, skills: [] })
  const counts: number[] = []
  await act(async () =>
    root.render(
      <InlineSkillPicker
        workspaceRoot={null}
        query="grill"
        onPick={onPick}
        onMatchCountChange={(count) => counts.push(count)}
      />,
    ),
  )
  expect(document.body.textContent).not.toMatch(/No skills/)
  expect(counts).toEqual([])
  await act(async () => answer())
  expect(rows()).toEqual(['grill-me'])
  expect(counts).toEqual([1])
})
