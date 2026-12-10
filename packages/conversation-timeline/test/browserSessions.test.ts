import { expect, test } from 'vitest'
import { isStudioBrowserStep, turnBrowserSession } from '../src/browserSessions.js'
import type { TranscriptToolEntry } from '../src/conversationProjection.js'

const step = (id: string, name: string, extra: Partial<TranscriptToolEntry> = {}): TranscriptToolEntry => ({
  kind: 'tool',
  id,
  turnId: 'turn',
  name,
  status: 'done',
  ...extra,
})

test("Studio's browser tools are browser steps under any runtime's spelling, and another server's are not", () => {
  expect(isStudioBrowserStep({ name: 'mcp__sprintengine-studio__browser_open' })).toBe(true)
  expect(isStudioBrowserStep({ name: 'sprintengine-studio.browser_navigate' })).toBe(true)
  expect(isStudioBrowserStep({ name: 'browser_click', serverName: 'sprintengine-studio' })).toBe(true)
  expect(isStudioBrowserStep({ name: 'mcp__other__browser_open' })).toBe(false)
  expect(isStudioBrowserStep({ name: 'mcp__sprintengine-studio__canvas_open' })).toBe(false)
})

test('a turn with no browser step has no card', () => {
  expect(turnBrowserSession([step('a', 'Read')])).toBeNull()
})

test('the card names the page the agent was last on, with its title and newest picture, in front of the first step', () => {
  const session = turnBrowserSession([
    step('read', 'Read'),
    step('open', 'mcp__sprintengine-studio__browser_open', {
      input: { url: 'http://localhost:4000' },
      output: JSON.stringify({ url: 'http://localhost:4000/', title: 'Home' }),
    }),
    step('shot', 'mcp__sprintengine-studio__browser_screenshot', { images: ['/tmp/one.png'] }),
    step('nav', 'mcp__sprintengine-studio__browser_navigate', {
      input: { url: 'http://localhost:4000/pricing' },
      output: '{"url": "http://localhost:4000/pricing", "title": "Pricing \\u2014 Acme", "snapshot": "…cut',
      status: 'running',
    }),
  ])
  expect(session).toEqual({
    firstToolId: 'open',
    url: 'http://localhost:4000/pricing',
    title: 'Pricing — Acme',
    image: { toolUseId: 'shot', path: '/tmp/one.png' },
    live: true,
  })
})

test("a new page drops the old page's title", () => {
  const session = turnBrowserSession([
    step('open', 'mcp__sprintengine-studio__browser_open', {
      output: JSON.stringify({ url: 'https://example.com/', title: 'Example' }),
    }),
    step('nav', 'mcp__sprintengine-studio__browser_navigate', { input: { url: 'https://example.org/' } }),
  ])
  expect(session?.url).toBe('https://example.org/')
  expect(session?.title).toBeNull()
})
