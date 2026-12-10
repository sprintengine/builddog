import assert from 'node:assert/strict'

import { JSDOM } from 'jsdom'
import { act } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, test } from 'vitest'

import type { AppUpdateChannel, AppUpdateState, AppUpdateTrack } from '../../../../shared/electron-api'
import { BrandMark, useBuildIdentity } from './BrandMark'

// The dog that the signed-out account button wears: it is the white head
// (with an ink one for a light theme) only when main says the BUILD is a nightly, whatever channel the updater has
// been pointed at since. Neither build draws the icon's square tile.

const NIGHTLY = '0.6.0-nightly.20260923.41'

type Api = {
  updateGetState: () => Promise<AppUpdateState>
  onUpdateStateChanged: (cb: (state: AppUpdateState) => void) => () => void
}

let root: Root
let container: HTMLElement
let dom: JSDOM
let push: ((state: AppUpdateState) => void) | null

function stateFor(version: string, buildChannel: AppUpdateTrack, channel: AppUpdateChannel): AppUpdateState {
  return {
    status: 'idle',
    version,
    channel,
    buildChannel,
    packaged: channel !== 'dev',
    updateVersion: null,
    releaseName: null,
    releaseNotes: null,
    releaseNotesUrl: null,
    downloaded: false,
    progress: null,
    errorMessage: null,
    lastCheckedAt: null,
    autoDownload: false,
    installRequiresAdmin: false,
    installOutcome: null,
  }
}

function install(initial: AppUpdateState) {
  const api: Api = {
    updateGetState: async () => initial,
    onUpdateStateChanged: (cb) => {
      push = cb
      return () => {
        push = null
      }
    },
  }
  ;(window as unknown as { api: Api }).api = api
}

function Probe() {
  const identity = useBuildIdentity()
  return (
    <span data-version={identity?.version ?? ''}>
      <BrandMark identity={identity} className="icon-lg" />
    </span>
  )
}

async function mount() {
  await act(async () => {
    root.render(<Probe />)
  })
}

function nightlyHead(): boolean {
  return /nightly/.test(container.querySelector('img')?.getAttribute('src') ?? '')
}

function mark(): HTMLElement {
  const face = container.querySelector<HTMLElement>('[data-build]')
  assert.ok(face, 'the mark renders')
  return face
}

beforeEach(() => {
  dom = new JSDOM('<!doctype html><html><body></body></html>', { url: 'http://localhost', pretendToBeVisual: true })
  const g = globalThis as unknown as Record<string, unknown>
  g.window = dom.window
  g.document = dom.window.document
  g.navigator = dom.window.navigator
  g.HTMLElement = dom.window.HTMLElement
  g.Node = dom.window.Node
  g.MouseEvent = dom.window.MouseEvent
  g.KeyboardEvent = dom.window.KeyboardEvent
  g.getComputedStyle = dom.window.getComputedStyle
  g.IS_REACT_ACT_ENVIRONMENT = true
  container = dom.window.document.createElement('div')
  dom.window.document.body.appendChild(container)
  root = createRoot(container)
  push = null
})

afterEach(async () => {
  await act(async () => root.unmount())
})

test('a stable build is the orange head', async () => {
  install(stateFor('0.5.2', 'stable', 'stable'))
  await mount()
  assert.ok(mark().querySelector('img'))
  assert.equal(mark().dataset.build, 'stable')
  assert.equal(nightlyHead(), false)
  assert.equal((mark().textContent ?? '').trim(), '', 'the brand carries no text')
})

test('a stable build following nightly is still not drawn as a nightly', async () => {
  install(stateFor('0.5.2', 'stable', 'nightly'))
  await mount()
  assert.equal(nightlyHead(), false)
})

test('a nightly build is the white head, with no tile behind it', async () => {
  install(stateFor(NIGHTLY, 'nightly', 'nightly'))
  await mount()
  assert.equal(mark().dataset.build, 'nightly')
  assert.equal(nightlyHead(), true)
  assert.ok(mark().querySelector(':scope > img.icon-lg'), 'the head sits straight in the mark')
})

test('a nightly carries an ink head that a light theme shows in place of the white one', async () => {
  install(stateFor(NIGHTLY, 'nightly', 'nightly'))
  await mount()
  const heads = [...mark().querySelectorAll('img')]
  assert.deepEqual(
    heads.map((head) => [head.classList.contains('build-dog-on-dark'), head.classList.contains('build-dog-on-light')]),
    [
      [true, false],
      [false, true],
    ],
  )
  assert.ok(heads.every((head) => head.classList.contains('icon-lg')))
})

test('a nightly switched to stable keeps the white head until the stable build installs', async () => {
  install(stateFor(NIGHTLY, 'nightly', 'nightly'))
  await mount()
  await act(async () => push?.(stateFor(NIGHTLY, 'nightly', 'stable')))
  assert.equal(nightlyHead(), true)
  await act(async () => push?.(stateFor('0.6.0', 'stable', 'stable')))
  assert.equal(nightlyHead(), false)
  assert.equal(container.querySelector('[data-version]')?.getAttribute('data-version'), '0.6.0')
})

test('a window without an updater draws the bare dog', async () => {
  ;(window as unknown as { api: object }).api = {}
  await mount()
  assert.equal(mark().dataset.build, 'stable')
})
