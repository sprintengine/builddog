// @vitest-environment jsdom
import { act, createRef } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { TRANSCRIPT_FOOT } from './transcriptEnds'
import { TranscriptJumpToLatest } from './TranscriptJumpToLatest'

// The browser's word on whether the transcript's foot is on screen.
let say: ((shown: boolean) => void) | null = null
let watched: Element | null = null

let root: Root
let host: HTMLElement

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.stubGlobal(
    'IntersectionObserver',
    class {
      constructor(callback: IntersectionObserverCallback) {
        say = (shown) =>
          act(() =>
            callback([{ isIntersecting: shown } as IntersectionObserverEntry], this as unknown as IntersectionObserver),
          )
      }
      observe(target: Element) {
        watched = target
      }
      disconnect() {}
    },
  )
  host = document.body.appendChild(document.createElement('div'))
  root = createRoot(host)
})

afterEach(() => {
  act(() => root.unmount())
  host.remove()
  vi.unstubAllGlobals()
})

test('the button waits until the end of the latest reply is off screen, and a reply that was on screen is not new', () => {
  const transcript = createRef<HTMLDivElement>()
  let unseen = 1
  let questionWaiting = false
  const draw = () =>
    act(() =>
      root.render(
        <div>
          <div ref={transcript}>{TRANSCRIPT_FOOT}</div>
          <TranscriptJumpToLatest
            transcriptRef={transcript}
            dogShown={false}
            questionWaiting={questionWaiting}
            newReplies={() => unseen}
            onSeen={() => {
              unseen = 0
            }}
            onJump={() => undefined}
          />
        </div>,
      ),
    )
  draw()
  expect(watched?.hasAttribute('data-transcript-foot')).toBe(true)
  expect(host.querySelector('button')).toBeNull()
  // A card opened above the message box: the room below the reply is cut off, the reply is not.
  say!(true)
  expect(host.querySelector('button')).toBeNull()
  // Another reply finishes in view, then the reader scrolls up.
  unseen = 1
  draw()
  say!(false)
  expect(host.querySelector('button')?.textContent).toBe('Jump to latest')
  // One that finishes below the fold is new.
  unseen = 1
  draw()
  expect(host.querySelector('button')?.textContent).toBe('1 new reply')
  // A question the agent waits on is said first.
  questionWaiting = true
  draw()
  say!(false)
  expect(host.querySelector('button')?.textContent).toBe('Question waiting')
  say!(true)
  expect(host.querySelector('button')).toBeNull()
})
