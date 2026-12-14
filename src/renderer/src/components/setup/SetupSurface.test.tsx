// @vitest-environment jsdom
//
// First-run setup's frame: a step that says it does not show is passed over,
// going on and going back, and has no progress mark. Skip gives the step's
// own answer before it moves on.
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'

const fixtures = vi.hoisted(() => ({ offerOpen: false, skipped: 0 }))

vi.mock('./steps', async () => {
  const { useSetupSkip } = await import('./setupStep')
  const words = (name: string) => ({ headline: [name, ''], sentence: '' })
  function OfferBody() {
    useSetupSkip(() => {
      fixtures.skipped += 1
    })
    return <p>offer body</p>
  }
  const steps = {
    welcome: { words: { ...words('welcome'), action: 'Go' }, place: { kind: 'full' } },
    agentSetup: {
      words: words('offer'),
      Body: OfferBody,
      place: { kind: 'core' },
      shows: async () => fixtures.offerOpen,
    },
    agents: { words: words('agents'), Body: () => <p>agents body</p>, place: { kind: 'core' } },
    look: { words: words('look'), Body: () => <p>look body</p>, place: { kind: 'core' } },
    done: { words: { ...words('done'), action: 'Done' }, place: { kind: 'full' } },
  }
  const order = ['welcome', 'agentSetup', 'agents', 'look', 'done']
  return {
    SETUP_STEPS: Object.fromEntries(Object.entries(steps).map(([id, step]) => [id, { ...step, id }])),
    SETUP_ORDER: order,
    SETUP_CORE_STEPS: ['agentSetup', 'agents', 'look'],
  }
})

vi.mock('./firstRunSetup', () => ({ leaveFirstRunSetup: () => undefined }))

const { default: SetupSurface } = await import('./SetupSurface')

let root: Root
let host: HTMLDivElement

beforeEach(() => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  fixtures.offerOpen = false
  fixtures.skipped = 0
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
})

afterEach(async () => {
  await act(async () => root.unmount())
  host.remove()
})

async function press(name: string): Promise<void> {
  const button = [...host.querySelectorAll('button')].find((candidate) => candidate.textContent?.includes(name))
  if (!button) throw new Error(`No button named ${name}`)
  await act(async () => button.click())
}

const marks = () => host.querySelector('.setup-marks')?.getAttribute('aria-label')

test('a step that does not show is passed over both ways, and has no mark', async () => {
  await act(async () => root.render(<SetupSurface />))
  await press('Go')
  expect(host.textContent).toContain('agents body')
  expect(marks()).toBe('Step 1 of 2')
  await press('Back')
  expect(host.textContent).toContain('welcome')
  expect(host.textContent).not.toContain('offer body')
})

test('a step that shows is walked to, and Skip gives its answer before moving on', async () => {
  fixtures.offerOpen = true
  await act(async () => root.render(<SetupSurface />))
  await press('Go')
  expect(host.textContent).toContain('offer body')
  expect(marks()).toBe('Step 1 of 3')
  await press('Skip')
  expect(fixtures.skipped).toBe(1)
  expect(host.textContent).toContain('agents body')
})
