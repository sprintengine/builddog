// @vitest-environment jsdom
//
// First-run setup's setup step: BuildDog's own setup is picked, with a ticked
// row for each agent that has something to bring. The existing setup hides
// the rows and imports nothing. Skip answers the offer with nothing, and an
// upgrade, whose import is already answered, never shows the step.
import React, { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'

import type { AgentSetupImportOffer } from '../../../../../../packages/studio-protocol/src/public'
import { SetupFrameContext, type SetupContinueHandler, type SetupSkipHandler } from '../setupStep'

const fixtures = vi.hoisted(() => ({
  offer: null as AgentSetupImportOffer | null,
  /** A read of the offer that has not answered yet, or one that fails, when set. */
  offerRead: null as Promise<AgentSetupImportOffer | null> | null,
  setup: 'builddog' as 'builddog' | 'global',
  chosen: [] as string[],
  answered: [] as string[][],
}))

vi.mock('../../../studio/agentSetupImport', () => ({
  readAgentSetupImportOffer: () => fixtures.offerRead ?? Promise.resolve(fixtures.offer),
  readWindowAgentSetup: async () => fixtures.setup,
  chooseWindowAgentSetup: async (setup: string) => {
    fixtures.chosen.push(setup)
  },
  answerAgentSetupImport: async (runtimes: readonly string[]) => {
    fixtures.answered.push([...runtimes])
    return [...runtimes]
  },
}))

const { step } = await import('./agentSetup')

const holds = { instructions: 'CLAUDE.md', skills: 14, plugins: 3, mcpServers: 5 }

let root: Root
let host: HTMLDivElement
let onContinue: SetupContinueHandler | null
let onSkip: SetupSkipHandler | null

beforeEach(() => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  fixtures.offer = {
    state: 'offered',
    runtimes: [
      { runtime: 'claude', folder: '~/.claude', holds },
      {
        runtime: 'codex',
        folder: '~/.codex',
        holds: { instructions: 'AGENTS.md', skills: 0, plugins: 0, mcpServers: 2 },
      },
    ],
  }
  fixtures.offerRead = null
  fixtures.setup = 'builddog'
  fixtures.chosen = []
  fixtures.answered = []
  onContinue = null
  onSkip = null
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
})

afterEach(async () => {
  await act(async () => root.unmount())
  host.remove()
})

/** The step's body in a frame of its own, which keeps its state and its handlers, and draws the body again as the frame does. */
function Frame() {
  const Body = step.Body!
  const held = React.useRef(new Map<string, unknown>())
  const [, redraw] = React.useState(0)
  const frame = React.useMemo(
    () => ({
      openSubStep: () => undefined,
      subStepDone: () => false,
      setContinueHandler: (handler: SetupContinueHandler | null) => {
        onContinue = handler
      },
      setSkipHandler: (handler: SetupSkipHandler | null) => {
        onSkip = handler
      },
      readState: (key: string) => ({ found: held.current.has(key), value: held.current.get(key) }),
      writeState: (key: string, value: unknown) => {
        held.current.set(key, value)
        redraw((n) => n + 1)
      },
    }),
    [],
  )
  return (
    <SetupFrameContext.Provider value={frame}>
      <Body />
    </SetupFrameContext.Provider>
  )
}

async function render(): Promise<void> {
  await act(async () => root.render(<Frame />))
}

const rows = () => [...host.querySelectorAll('[role="checkbox"]')]
const choice = (name: string) =>
  [...host.querySelectorAll<HTMLElement>('[role="radio"]')].find((radio) => radio.textContent?.includes(name))!

test('BuildDog’s own setup is picked, with a ticked row for each agent and what it holds', async () => {
  await render()
  expect(choice("Use BuildDog's own setup").getAttribute('aria-checked')).toBe('true')
  expect(rows().map((row) => row.getAttribute('aria-checked'))).toEqual(['true', 'true'])
  expect(host.textContent).toContain('Claude Code')
  expect(host.textContent).toContain('CLAUDE.md, 14 skills, 3 plugins, 5 MCP servers')
})

test('Continue imports the ticked rows into BuildDog’s own setup', async () => {
  await render()
  await act(async () => (rows()[1] as HTMLElement).click())
  expect(rows()[1].getAttribute('aria-checked')).toBe('false')
  await act(async () => {
    await onContinue!()
  })
  expect(fixtures.chosen).toEqual(['builddog'])
  expect(fixtures.answered).toEqual([['claude']])
})

test('the existing setup hides the rows, and Continue chooses it and imports nothing', async () => {
  await render()
  await act(async () => choice('Use your existing setup').click())
  expect(rows()).toHaveLength(0)
  await act(async () => {
    await onContinue!()
  })
  expect(fixtures.chosen).toEqual(['global'])
  expect(fixtures.answered).toEqual([])
})

test('Skip answers the offer with nothing picked', async () => {
  await render()
  await act(async () => {
    await onSkip!()
  })
  expect(fixtures.answered).toEqual([[]])
  expect(fixtures.chosen).toEqual([])
})

test('the step shows while the offer is open, and never on an upgrade, which has answered it', async () => {
  expect(await step.shows!()).toBe(true)
  fixtures.offer = { state: 'done', runtimes: [] }
  expect(await step.shows!()).toBe(false)
  fixtures.offer = null
  expect(await step.shows!()).toBe(false)
})

test('Continue answers nothing until the offer has been read, and a failed read can be tried again', async () => {
  let finish: (offer: AgentSetupImportOffer) => void = () => undefined
  fixtures.offerRead = new Promise((resolve) => (finish = resolve))
  await render()
  expect(await onContinue!()).toBe(false)
  expect(fixtures.answered).toEqual([])
  await act(async () => finish(fixtures.offer!))
  expect(rows()).toHaveLength(2)

  await act(async () => root.unmount())
  root = createRoot(host)
  fixtures.offerRead = Promise.reject(new Error('The server did not answer.'))
  await render()
  expect(await onContinue!()).toBe(false)
  expect(fixtures.answered).toEqual([])
  fixtures.offerRead = null
  const retry = [...host.querySelectorAll('button')].find((button) => button.textContent === 'Try again')!
  await act(async () => retry.click())
  expect(rows()).toHaveLength(2)
})

test('setup that runs again starts on the machine’s own choice, and keeps it', async () => {
  fixtures.setup = 'global'
  await render()
  expect(choice('Use your existing setup').getAttribute('aria-checked')).toBe('true')
  expect(rows()).toHaveLength(0)
  await act(async () => {
    await onContinue!()
  })
  expect(fixtures.chosen).toEqual(['global'])
  expect(fixtures.answered).toEqual([])
})
