/**
 * The lines the background tray renders. The rule under test is
 * honesty: every counter names what main actually holds, and a zero is stated
 * rather than hidden behind an empty menu.
 */
import assert from 'node:assert/strict'
import {
  buildBackgroundTrayItems,
  describeBackgroundGateway,
  describeBackgroundSessions,
  describeBackgroundTooltip,
  describeWorkingCount,
  emptyBackgroundStatus,
  runBackgroundTrayAction,
  type BackgroundStatus,
} from './background-mode'
import { test } from 'vitest'

test('background-mode', async () => {
  function status(overrides: Partial<BackgroundStatus> = {}): BackgroundStatus {
    return { ...emptyBackgroundStatus(), ...overrides }
  }

  // nothing running: every line says so out loud
  {
    const empty = status()
    assert.equal(describeBackgroundSessions(empty), 'No agent sessions running')
    assert.equal(describeBackgroundGateway(empty), 'BuildDog gateway not listening')
    const items = buildBackgroundTrayItems(empty)
    assert.ok(items.some((item) => item.id === 'open'))
    assert.ok(items.some((item) => item.id === 'quit'))
  }

  // counts are pluralized and the tooltip carries both readouts, in order
  {
    const one = status({ agentSessions: 1, gateway: { running: true } })
    assert.equal(describeBackgroundSessions(one), '1 agent session running')
    assert.equal(describeBackgroundGateway(one), 'BuildDog gateway listening')
    assert.match(describeBackgroundTooltip(one), /^BuildDog · 1 agent session running · BuildDog gateway listening$/)

    const several = status({ agentSessions: 3 })
    assert.equal(describeBackgroundSessions(several), '3 agent sessions running')
  }

  // status lines are readouts, never controls; only open/quit are actionable
  {
    const items = buildBackgroundTrayItems(status({ agentSessions: 2 }))
    const actionable = items.filter((item) => item.kind === 'action').map((item) => item.id)
    assert.deepEqual(actionable, ['open', 'quit'])
    assert.equal(items.filter((item) => item.kind === 'separator').length, 1)
  }

  // the two actions dispatch to exactly one thing each — Quit must reach the
  // app's own quit, which is what runs the graceful shutdown path
  {
    const calls: string[] = []
    const actions = {
      open: () => calls.push('open'),
      openChat: () => calls.push('chat'),
      quit: () => calls.push('quit'),
    }
    for (const item of buildBackgroundTrayItems(status({ agentSessions: 1 }))) {
      runBackgroundTrayAction(item, actions)
    }
    assert.deepEqual(calls, ['open', 'quit'], 'no status line is wired to an action')
  }

  console.log('background-mode model tests passed')
})

const chat = (name: string, chatId = name) => ({ name, environmentId: 'env-here', chatId })

test('what is working is counted, and at zero there is no number', () => {
  const none = emptyBackgroundStatus()
  assert.equal(describeWorkingCount(none), '')
  assert.doesNotMatch(describeBackgroundTooltip(none), /working/)
  const two = { ...none, working: [chat('Fix the login'), chat('Rex')] }
  assert.equal(describeWorkingCount(two), '2')
  assert.match(describeBackgroundTooltip(two), /^BuildDog · 2 agents working · /)
  assert.match(describeBackgroundTooltip({ ...none, working: [chat('Rex')] }), /1 agent working/)
})

test('what is working leads the menu by name, and each opens its own chat', () => {
  const working = [chat('Fix the login', 'chat-1'), chat('a'.repeat(200), 'chat-2')]
  const items = buildBackgroundTrayItems({ ...emptyBackgroundStatus(), working })
  assert.deepEqual(
    items.map((item) => item.id),
    ['chat', 'chat', 'separator', 'header', 'sessions', 'gateway', 'separator', 'open', 'quit'],
  )
  assert.equal(items[0]!.label, 'Fix the login')
  assert.equal(items[1]!.label!.length, 60, 'a long name is cut')
  const opened: string[] = []
  const actions = { open: () => {}, openChat: ({ chatId }: { chatId: string }) => opened.push(chatId), quit: () => {} }
  for (const item of items) runBackgroundTrayAction(item, actions)
  assert.deepEqual(opened, ['chat-1', 'chat-2'])
})
