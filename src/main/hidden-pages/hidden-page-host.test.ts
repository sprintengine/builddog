/**
 * A hidden page's host: its start on the first call, its calls side by side,
 * the one restart after a crash, the timeout that keeps the page, the size
 * limit on an answer, a new document, and the stop.
 *
 * Every one of those is a rule about what happens when a page misbehaves, so
 * each page here is a stub that misbehaves on demand, and the clock is a list
 * of callbacks: a test that had to wait out a thirty-second timeout would
 * never be run.
 */
import assert from 'node:assert/strict'

import { describe, test } from 'vitest'

import type { HiddenPageCallMessage, HiddenPagePortMessage } from '../../shared/hidden-pages'
import { HIDDEN_PAGE_MAX_BYTES } from '../../shared/hidden-pages'
import {
  createHiddenPageHost,
  HiddenPageStartError,
  type HiddenPageDocument,
  type HiddenPageHostDeps,
  type HiddenPageTransport,
} from './hidden-page-host'

type FakeClock = {
  setTimer: (fn: () => void, ms: number) => { cancel(): void }
  advance: (ms: number) => void
}

function createClock(): FakeClock {
  let now = 0
  let nextId = 0
  const timers = new Map<number, { at: number; fn: () => void }>()
  return {
    setTimer(fn, ms) {
      const id = nextId++
      timers.set(id, { at: now + ms, fn })
      return { cancel: () => timers.delete(id) }
    },
    advance(ms) {
      now += ms
      for (const [id, timer] of [...timers]) {
        if (timer.at > now) continue
        timers.delete(id)
        timer.fn()
      }
    },
  }
}

/** One start of one page, which does what the test tells it. */
type FakePage = {
  document: HiddenPageDocument
  posted: HiddenPageCallMessage[]
  stopped: boolean
  ready(): void
  fail(kind: 'failed' | 'crashed', message?: string): void
  answer(id: number, value: unknown): void
  refuse(id: number, code: 'unknown_method' | 'failed', message: string): void
  log(level: 'error' | 'warn', message: string): void
  crash(): void
}

function createPages(options: { autoReady?: boolean; autoAnswer?: (call: HiddenPageCallMessage) => unknown } = {}) {
  const pages: FakePage[] = []
  const transport = (): HiddenPageTransport => {
    const messageListeners = new Set<(message: HiddenPagePortMessage) => void>()
    const crashListeners = new Set<(reason: string) => void>()
    let settle: { resolve(): void; reject(error: Error): void } | null = null
    const emit = (message: HiddenPagePortMessage): void => {
      for (const listener of [...messageListeners]) listener(message)
    }
    const page: FakePage = {
      document: { hash: '', html: '' },
      posted: [],
      stopped: false,
      ready: () => settle?.resolve(),
      fail: (kind, message = 'boom') => settle?.reject(new HiddenPageStartError(kind, message)),
      answer: (id, value) => emit({ kind: 'answer', id, ok: true, value }),
      refuse: (id, code, message) => emit({ kind: 'answer', id, ok: false, code, message }),
      log: (level, message) => emit({ kind: 'log', level, message }),
      crash: () => {
        settle?.reject(new HiddenPageStartError('crashed', 'gone'))
        for (const listener of [...crashListeners]) listener('gone')
      },
    }
    pages.push(page)
    return {
      start(document) {
        page.document = document
        return new Promise<void>((resolve, reject) => {
          settle = { resolve, reject }
          if (options.autoReady) resolve()
        })
      },
      post(message) {
        if (page.stopped) throw new Error('stopped')
        page.posted.push(message)
        if (options.autoAnswer) {
          const value = options.autoAnswer(message)
          queueMicrotask(() => page.answer(message.id, value))
        }
      },
      onMessage(listener) {
        messageListeners.add(listener)
        return () => messageListeners.delete(listener)
      },
      onCrashed(listener) {
        crashListeners.add(listener)
        return () => crashListeners.delete(listener)
      },
      stop() {
        page.stopped = true
      },
    }
  }
  return { pages, transport }
}

const doc = (hash: string): HiddenPageDocument => ({ hash, html: `<!doctype html><p>${hash}</p>` })
const call = (method: string, params: unknown = {}, document = doc('a'), timeoutMs = 30_000) => ({
  document,
  method,
  params,
  timeoutMs,
})

/** Let the host's awaits run. */
const settle = async (): Promise<void> => {
  for (let i = 0; i < 10; i += 1) await Promise.resolve()
}

function host(deps: Partial<HiddenPageHostDeps> & Pick<HiddenPageHostDeps, 'transport'>) {
  return createHiddenPageHost({ pageId: 'measure', ...deps })
}

describe('hidden page host', () => {
  test('starts the page on the first call and keeps it for the next', async () => {
    const { pages, transport } = createPages({ autoReady: true, autoAnswer: (m) => ({ echoed: m.params }) })
    const pageHost = host({ transport })
    assert.equal(pageHost.running(), false)

    const first = await pageHost.call(call('echo', { n: 1 }))
    assert.deepEqual(first, { ok: true, value: { echoed: { n: 1 } } })
    const second = await pageHost.call(call('echo', { n: 2 }))
    assert.deepEqual(second, { ok: true, value: { echoed: { n: 2 } } })

    assert.equal(pages.length, 1, 'one page served both calls')
    assert.equal(pages[0].document.hash, 'a')
    assert.equal(pageHost.running(), true)
  })

  test('waits for the page to say that it is ready before posting a call', async () => {
    const { pages, transport } = createPages()
    const pageHost = host({ transport })
    const answer = pageHost.call(call('measure', { text: 'hello' }))
    await settle()
    assert.equal(pages[0].posted.length, 0)
    pages[0].ready()
    await settle()
    assert.equal(pages[0].posted.length, 1)
    pages[0].answer(pages[0].posted[0].id, { width: 42 })
    assert.deepEqual(await answer, { ok: true, value: { width: 42 } })
  })

  test('runs calls side by side and matches each answer to its call', async () => {
    const { pages, transport } = createPages({ autoReady: true })
    const pageHost = host({ transport })
    const one = pageHost.call(call('one'))
    const two = pageHost.call(call('two'))
    await settle()
    const [first, second] = pages[0].posted
    assert.deepEqual([first.method, second.method], ['one', 'two'])
    pages[0].answer(second.id, 'second')
    pages[0].answer(first.id, 'first')
    assert.deepEqual(await one, { ok: true, value: 'first' })
    assert.deepEqual(await two, { ok: true, value: 'second' })
  })

  test('passes on a refusal from the page', async () => {
    const { pages, transport } = createPages({ autoReady: true })
    const pageHost = host({ transport })
    const answer = pageHost.call(call('nope'))
    await settle()
    pages[0].refuse(pages[0].posted[0].id, 'unknown_method', 'The page serves no method called nope.')
    assert.deepEqual(await answer, {
      ok: false,
      code: 'unknown_method',
      message: 'The page serves no method called nope.',
    })
  })

  test('answers timeout after the call’s own timeout, and keeps the page', async () => {
    const clock = createClock()
    const { pages, transport } = createPages({ autoReady: true })
    const pageHost = host({ transport, setTimer: clock.setTimer })
    const slow = pageHost.call(call('slow', {}, doc('a'), 5_000))
    await settle()
    clock.advance(4_999)
    await settle()
    clock.advance(1)
    const answer = await slow
    assert.equal(answer.ok, false)
    assert.equal(!answer.ok && answer.code, 'timeout')

    // An answer that comes after its call gave up is dropped.
    pages[0].answer(pages[0].posted[0].id, 'late')

    const next = pageHost.call(call('fast'))
    await settle()
    assert.equal(pages.length, 1, 'the page that was slow is kept')
    pages[0].answer(pages[0].posted[1].id, 'quick')
    assert.deepEqual(await next, { ok: true, value: 'quick' })
  })

  test('starts a page that crashed under a call again, once, and runs the call there', async () => {
    const { pages, transport } = createPages({ autoReady: true })
    const pageHost = host({ transport })
    const answer = pageHost.call(call('measure'))
    await settle()
    pages[0].crash()
    await settle()
    assert.equal(pages[0].stopped, true)
    assert.equal(pages.length, 2, 'a fresh page started')
    assert.equal(pages[1].posted[0].method, 'measure')
    pages[1].answer(pages[1].posted[0].id, 'after the crash')
    assert.deepEqual(await answer, { ok: true, value: 'after the crash' })
  })

  test('answers unavailable when the page crashes a second time', async () => {
    const { pages, transport } = createPages({ autoReady: true })
    const pageHost = host({ transport })
    const answer = pageHost.call(call('measure'))
    await settle()
    pages[0].crash()
    await settle()
    pages[1].crash()
    const result = await answer
    assert.equal(!result.ok && result.code, 'unavailable')
    assert.equal(pages.length, 2, 'no third start')

    // The next call is a new call, and starts the page afresh.
    const next = pageHost.call(call('measure'))
    await settle()
    assert.equal(pages.length, 3)
    pages[2].answer(pages[2].posted[0].id, 'back')
    assert.deepEqual(await next, { ok: true, value: 'back' })
  })

  test('starts a page that crashed between calls again for the next call', async () => {
    const { pages, transport } = createPages({ autoReady: true, autoAnswer: () => 'ok' })
    const pageHost = host({ transport })
    await pageHost.call(call('one'))
    pages[0].crash()
    assert.equal(pageHost.running(), false)
    assert.deepEqual(await pageHost.call(call('two')), { ok: true, value: 'ok' })
    assert.equal(pages.length, 2)
  })

  test('does not start a page again whose mount failed', async () => {
    const { pages, transport } = createPages()
    const pageHost = host({ transport })
    const answer = pageHost.call(call('measure'))
    await settle()
    pages[0].fail('failed', 'mount threw: no canvas')
    const result = await answer
    assert.equal(result.ok, false)
    assert.equal(!result.ok && result.code, 'unavailable')
    assert.match(!result.ok ? result.message : '', /mount threw: no canvas/u)
    assert.equal(pages.length, 1)
    assert.equal(pages[0].stopped, true)
  })

  test('starts again once when the page never said that it was ready', async () => {
    const { pages, transport } = createPages()
    const pageHost = host({ transport })
    const answer = pageHost.call(call('measure'))
    await settle()
    pages[0].fail('crashed', 'did not say ready')
    await settle()
    assert.equal(pages.length, 2)
    pages[1].ready()
    await settle()
    pages[1].answer(pages[1].posted[0].id, 'fine')
    assert.deepEqual(await answer, { ok: true, value: 'fine' })
  })

  test('answers too_large for an answer over the limit', async () => {
    const { pages, transport } = createPages({ autoReady: true })
    const pageHost = host({ transport, measure: (value) => (value === 'huge' ? HIDDEN_PAGE_MAX_BYTES + 1 : 10) })
    const big = pageHost.call(call('render'))
    await settle()
    pages[0].answer(pages[0].posted[0].id, 'huge')
    const result = await big
    assert.equal(!result.ok && result.code, 'too_large')

    const fits = pageHost.call(call('render'))
    await settle()
    pages[0].answer(pages[0].posted[1].id, 'small')
    assert.deepEqual(await fits, { ok: true, value: 'small' })
  })

  test('measures a real answer at the limit with the structured clone’s size', async () => {
    const { pages, transport } = createPages({ autoReady: true })
    const pageHost = host({ transport })
    const big = pageHost.call(call('render'))
    await settle()
    pages[0].answer(pages[0].posted[0].id, new Uint8Array(HIDDEN_PAGE_MAX_BYTES + 1))
    const result = await big
    assert.equal(!result.ok && result.code, 'too_large')
  })

  test('answers failed for an answer that cannot be measured', async () => {
    const { pages, transport } = createPages({ autoReady: true })
    const pageHost = host({ transport })
    const answer = pageHost.call(call('render'))
    await settle()
    pages[0].answer(pages[0].posted[0].id, () => 'a function')
    const result = await answer
    assert.equal(!result.ok && result.code, 'failed')
  })

  test('starts the new document when a call names one', async () => {
    const { pages, transport } = createPages({ autoReady: true, autoAnswer: () => 'ok' })
    const pageHost = host({ transport })
    await pageHost.call(call('one', {}, doc('a')))
    await pageHost.call(call('two', {}, doc('b')))
    assert.equal(pages.length, 2)
    assert.equal(pages[0].stopped, true)
    assert.equal(pages[1].document.hash, 'b')
  })

  test('stop closes the page and answers the waiting calls without starting it again', async () => {
    const { pages, transport } = createPages({ autoReady: true })
    const pageHost = host({ transport })
    const waiting = pageHost.call(call('slow'))
    await settle()
    pageHost.stop()
    const result = await waiting
    assert.equal(!result.ok && result.code, 'unavailable')
    assert.equal(pages[0].stopped, true)
    assert.equal(pages.length, 1, 'the stop did not start another page')
    assert.equal(pageHost.running(), false)
  })

  test('stop while the page starts answers the call and leaves no page', async () => {
    const { pages, transport } = createPages()
    const pageHost = host({ transport })
    const starting = pageHost.call(call('measure'))
    await settle()
    pageHost.stop()
    pages[0].fail('crashed', 'closed')
    const result = await starting
    assert.equal(!result.ok && result.code, 'unavailable')
    assert.equal(pages.length, 1)
  })

  test('hands on what the page prints', async () => {
    const lines: string[] = []
    const { pages, transport } = createPages({ autoReady: true, autoAnswer: () => 'ok' })
    const pageHost = host({ transport, onLog: (level, message) => lines.push(`${level}: ${message}`) })
    await pageHost.call(call('one'))
    pages[0].log('warn', 'font fell back')
    assert.deepEqual(lines, ['warn: font fell back'])
  })
})
