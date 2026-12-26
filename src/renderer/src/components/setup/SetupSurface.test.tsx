// @vitest-environment jsdom
//
// First-run setup's frame: a step that says it does not show is passed over,
// going on and going back, and has no progress mark. Skip gives the step's
// own answer before it moves on. The finale hands the window back by itself.
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'

const fixtures = vi.hoisted(() => ({ offerOpen: false, skipped: 0, left: 0, refuses: false }))

vi.mock('./steps', async () => {
  const { useSetupContinue, useSetupSkip } = await import('./setupStep')
  const words = (name: string) => ({ headline: [name, ''], sentence: '' })
  function OfferBody() {
    useSetupSkip(() => {
      fixtures.skipped += 1
    })
    useSetupContinue(() => {
      if (fixtures.refuses) throw new Error('The disk is full.')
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
    done: { words: words('done'), place: { kind: 'finale' } },
  }
  const order = ['welcome', 'agentSetup', 'agents', 'look', 'done']
  return {
    SETUP_STEPS: Object.fromEntries(Object.entries(steps).map(([id, step]) => [id, { ...step, id }])),
    SETUP_ORDER: order,
    SETUP_MARKED_STEPS: ['agentSetup', 'agents', 'look'],
  }
})

vi.mock('./firstRunSetup', () => ({
  leaveFirstRunSetup: () => {
    fixtures.left += 1
  },
}))

const { default: SetupSurface } = await import('./SetupSurface')

let root: Root
let host: HTMLDivElement

beforeEach(() => {
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  fixtures.offerOpen = false
  fixtures.skipped = 0
  fixtures.left = 0
  fixtures.refuses = false
  host = document.createElement('div')
  document.body.appendChild(host)
  root = createRoot(host)
})

afterEach(async () => {
  await act(async () => root.unmount())
  host.remove()
  vi.useRealTimers()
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

test('a step whose choices could not be applied says why, and goes on once they can be', async () => {
  fixtures.offerOpen = true
  fixtures.refuses = true
  vi.spyOn(console, 'error').mockImplementation(() => undefined)
  await act(async () => root.render(<SetupSurface />))
  await press('Go')
  await press('Continue')
  expect(host.textContent).toContain('offer body')
  expect(host.querySelector('[role="alert"]')?.textContent).toContain('The disk is full.')
  fixtures.refuses = false
  await press('Continue')
  expect(host.textContent).toContain('agents body')
})

test('the finale has nothing to press, and fades to the app by itself after a moment', async () => {
  vi.useFakeTimers()
  await act(async () => root.render(<SetupSurface />))
  await press('Go')
  await press('Continue')
  await press('Continue')
  const surface = () => host.querySelector<HTMLElement>('.setup-surface')!
  expect(surface().hasAttribute('data-finale')).toBe(true)
  // The window's own caption buttons aside, there is nothing to press.
  expect(host.querySelectorAll('.setup-sheet button')).toHaveLength(0)
  expect(host.querySelector('.setup-foot')).toBeNull()
  expect(host.querySelector('.setup-finale-tick')).not.toBeNull()

  await act(async () => vi.advanceTimersByTime(2000))
  expect(fixtures.left).toBe(0)
  expect(surface().hasAttribute('data-leaving')).toBe(false)

  await act(async () => vi.advanceTimersByTime(500))
  expect(surface().hasAttribute('data-leaving')).toBe(true)
  expect(fixtures.left).toBe(0)

  await act(async () => vi.advanceTimersByTime(400))
  expect(fixtures.left).toBe(1)
})

test('in the finale, the left arrow does not go back', async () => {
  vi.useFakeTimers()
  await act(async () => root.render(<SetupSurface />))
  await press('Go')
  await press('Continue')
  await press('Continue')
  const surface = host.querySelector<HTMLElement>('.setup-surface')!
  await act(async () => {
    surface.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true }))
  })
  expect(surface.hasAttribute('data-finale')).toBe(true)
})
