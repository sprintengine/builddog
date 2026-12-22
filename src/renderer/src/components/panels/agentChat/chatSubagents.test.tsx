// A sub-agent's row says how it stands in words. One that a usage limit
// stopped, and that Studio resumes when the limit resets, says until when it
// waits rather than that it failed.
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, test } from 'vitest'

import { SubagentStatusWords, type StudioSubagent } from './chatSubagents'
import { formatResumeClock } from './usageLimitResume'

const subagent = (over: Partial<StudioSubagent> = {}): StudioSubagent => ({
  id: 'child-1',
  name: 'Reviewer',
  cli: 'claude-code',
  readOnly: false,
  status: 'failed',
  task: 'Review the diff',
  startedAt: 1_000,
  endedAt: 10_000,
  error: 'Claude usage limit reached',
  ...over,
})

test('a sub-agent that a usage limit stopped says until when it waits for the limit', () => {
  const resumeAt = Date.now() + 2 * 60 * 60_000
  const text = renderToStaticMarkup(<SubagentStatusWords subagent={subagent({ resumeAt })} />)
  expect(text).toContain(`Waits for the usage limit until ${formatResumeClock(resumeAt, Date.now())}`)
  expect(text).not.toContain('Failed')
})

test('a failed sub-agent with no resume scheduled says that it failed', () => {
  const text = renderToStaticMarkup(<SubagentStatusWords subagent={subagent()} />)
  expect(text).toContain('Failed after 9s')
})

test('a sub-agent whose CLI is not signed in says that, not that it failed', () => {
  const failure = { kind: 'auth_expired' as const, retryable: false }
  const text = renderToStaticMarkup(<SubagentStatusWords subagent={subagent({ failure })} />)
  expect(text).toContain('Not signed in')
  expect(text).not.toContain('Failed')
})
