import assert from 'node:assert/strict'
import type { IMarker } from '@xterm/xterm'

import {
  createTerminalShellMarkTracker,
  terminalPromptSearchAnchor,
  type TerminalShellMarkTerminal,
} from './terminalShellMarks'
import { test } from 'vitest'

test('terminalShellMarks', async () => {
  /**
   * A terminal whose cursor line the test moves by hand.
   *
   * Markers are the only thing the tracker takes from xterm, and the two
   * properties that matter are the ones this double reproduces: a marker
   * remembers the line it was made on, and a marker whose line leaves the buffer
   * reports -1 for ever afterwards.
   */
  function createFakeTerminal(): TerminalShellMarkTerminal & {
    cursorLine: number
    bufferType: 'normal' | 'alternate'
    markers: Array<{ line: number; disposed: boolean }>
    refuseMarkers: boolean
    trim: (line: number) => void
  } {
    const markers: Array<{ line: number; disposed: boolean }> = []
    const fake = {
      cursorLine: 0,
      bufferType: 'normal' as 'normal' | 'alternate',
      markers,
      refuseMarkers: false,
      buffer: {
        get active() {
          return { type: fake.bufferType }
        },
      },
      registerMarker: (): IMarker | undefined => {
        if (fake.refuseMarkers) return undefined
        const record = { line: fake.cursorLine, disposed: false }
        markers.push(record)
        return {
          id: markers.length,
          get line() {
            return record.line
          },
          isDisposed: false,
          onDispose: (() => ({ dispose: () => {} })) as unknown as IMarker['onDispose'],
          dispose: () => {
            record.disposed = true
          },
        } as IMarker
      },
      /** Everything at or above `line` scrolled out of the buffer. */
      trim: (line: number) => {
        for (const record of markers) if (record.line <= line) record.line = -1
      },
    }
    return fake
  }

  function promptLines(tracker: ReturnType<typeof createTerminalShellMarkTracker>): number[] {
    const lines: number[] = []
    for (let line = tracker.nextPromptLine(-1); line !== null; line = tracker.nextPromptLine(line)) lines.push(line)
    return lines
  }

  function promptAt(
    terminal: ReturnType<typeof createFakeTerminal>,
    tracker: ReturnType<typeof createTerminalShellMarkTracker>,
    line: number,
  ): void {
    terminal.cursorLine = line
    for (const payload of ['A', 'B', 'C', 'D;0']) tracker.handleOsc133(payload)
  }

  // The payload is printable by anything holding a pane: every agent CLI, every
  // file one of them `cat`s. Only a prompt start makes a prompt.
  function testOnlyAPromptStartIsAPrompt(): void {
    const terminal = createFakeTerminal()
    const tracker = createTerminalShellMarkTracker(terminal)
    for (const payload of ['', ';', 'P;Cwd=/etc', 'a', 'AA', 'A ', ' A', 'B', 'C', 'D', 'D;0', '__proto__']) {
      assert.equal(tracker.handleOsc133(payload), true)
    }
    assert.equal(terminal.markers.length, 0)
    terminal.cursorLine = 4
    // Emitters attach their own parameters to every mark.
    tracker.handleOsc133('A;aid=7')
    assert.deepEqual(promptLines(tracker), [4])
  }

  // A full-screen application owns the alternate buffer, and a marker registered
  // against it points at a line that ceases to exist when the app exits.
  function testTheAlternateBufferIsNotAPrompt(): void {
    const terminal = createFakeTerminal()
    const tracker = createTerminalShellMarkTracker(terminal)

    terminal.bufferType = 'alternate'
    for (const payload of ['A', 'B', 'C', 'D;0']) assert.equal(tracker.handleOsc133(payload), true)
    assert.deepEqual(promptLines(tracker), [])
    assert.equal(terminal.markers.length, 0, 'no markers were registered at all')

    terminal.bufferType = 'normal'
    promptAt(terminal, tracker, 2)
    assert.deepEqual(promptLines(tracker), [2])
  }

  // xterm hands back `undefined` rather than a marker for a disposed terminal;
  // the tracker has to stay usable rather than record a prompt it cannot find.
  function testARefusedMarkerIsNotAPrompt(): void {
    const terminal = createFakeTerminal()
    const tracker = createTerminalShellMarkTracker(terminal)

    terminal.refuseMarkers = true
    promptAt(terminal, tracker, 1)
    assert.deepEqual(promptLines(tracker), [])

    terminal.refuseMarkers = false
    promptAt(terminal, tracker, 8)
    assert.deepEqual(promptLines(tracker), [8])
  }

  function testNavigationFindsTheNearestPromptOnEachSide(): void {
    const terminal = createFakeTerminal()
    const tracker = createTerminalShellMarkTracker(terminal)

    for (const line of [10, 20, 30]) {
      terminal.cursorLine = line
      tracker.handleOsc133('A')
    }

    assert.equal(tracker.previousPromptLine(25), 20)
    assert.equal(tracker.previousPromptLine(20), 10, 'strictly above, so a second press keeps moving')
    assert.equal(tracker.previousPromptLine(10), null, 'nothing above the first prompt')
    assert.equal(tracker.nextPromptLine(10), 20)
    assert.equal(tracker.nextPromptLine(30), null)
    assert.equal(tracker.nextPromptLine(-1), 10, 'the top of the buffer still finds the first prompt')
  }

  // Scrollback is finite: a marker whose line is trimmed reports -1, and -1 is
  // not a line anyone can be scrolled to.
  function testTrimmedPromptsStopBeingNavigable(): void {
    const terminal = createFakeTerminal()
    const tracker = createTerminalShellMarkTracker(terminal)

    for (const line of [10, 20, 30]) {
      terminal.cursorLine = line
      tracker.handleOsc133('A')
    }
    terminal.trim(20)

    assert.deepEqual(promptLines(tracker), [30])
    assert.equal(tracker.previousPromptLine(35), 30)
    assert.equal(tracker.previousPromptLine(30), null, 'the trimmed prompts are gone, not at line -1')
  }

  // The payload is printable by anything in the pane, so an unbounded stream of
  // prompt starts is a memory-growth primitive unless the oldest fall off.
  function testPromptsAreBounded(): void {
    const terminal = createFakeTerminal()
    const tracker = createTerminalShellMarkTracker(terminal)

    for (let line = 0; line < 5_000; line += 1) {
      terminal.cursorLine = line
      tracker.handleOsc133('A')
    }

    const lines = promptLines(tracker)
    assert.equal(lines.length, 512)
    assert.equal(lines[lines.length - 1], 4_999, 'the newest prompts are the ones kept')
    assert.equal(
      terminal.markers.filter((marker) => !marker.disposed).length,
      512,
      'an evicted prompt has its marker disposed, not merely dropped',
    )
  }

  function testDisposeReleasesEveryMarker(): void {
    const terminal = createFakeTerminal()
    const tracker = createTerminalShellMarkTracker(terminal)

    promptAt(terminal, tracker, 1)
    promptAt(terminal, tracker, 3)
    assert.equal(terminal.markers.length, 2)

    tracker.dispose()
    assert.equal(
      terminal.markers.every((marker) => marker.disposed),
      true,
    )
    assert.deepEqual(promptLines(tracker), [])
  }

  // Whatever arrives, the handler claims the sequence: nothing else in the app
  // wants OSC 133, and returning false would only put it back on xterm's floor.
  function testEveryPayloadIsClaimed(): void {
    const terminal = createFakeTerminal()
    const tracker = createTerminalShellMarkTracker(terminal)
    for (const payload of ['A', 'B', 'C', 'D;0', 'D;nonsense', 'P;Cwd=/etc', '', '\u0000']) {
      assert.equal(tracker.handleOsc133(payload), true, `claimed: ${JSON.stringify(payload)}`)
    }
  }

  // `scrollToLine` clamps at the bottom of the buffer, so a jump into the last
  // screenful lands short of its target. Searching from the viewport again would
  // then find the same prompt every time — Next would stop moving.
  function testTheSearchAnchorSurvivesAClampedJump(): void {
    const anchor = (lastJumpLine: number | null, viewportY: number): number =>
      terminalPromptSearchAnchor({ viewportY, rows: 24, lastJumpLine })

    assert.equal(anchor(null, 100), 100, 'with no jump behind it, the viewport is the anchor')
    assert.equal(anchor(105, 102), 105, 'the clamped jump still aimed at 105, so Next resumes from there')
    assert.equal(anchor(105, 105), 105, 'an unclamped jump agrees with the viewport')
    assert.equal(anchor(105, 400), 400, 'a scroll that left the target behind drops the stale aim')
    assert.equal(anchor(105, 60), 60, 'the target is below the viewport bottom, so it is not the anchor')
    assert.equal(anchor(80, 100), 100, 'a target above the viewport is stale too')
    assert.equal(
      terminalPromptSearchAnchor({ viewportY: 5, rows: 0, lastJumpLine: 5 }),
      5,
      'a zero-row terminal still answers rather than dividing the viewport by nothing',
    )
  }

  testTheSearchAnchorSurvivesAClampedJump()
  testOnlyAPromptStartIsAPrompt()
  testTheAlternateBufferIsNotAPrompt()
  testARefusedMarkerIsNotAPrompt()
  testNavigationFindsTheNearestPromptOnEachSide()
  testTrimmedPromptsStopBeingNavigable()
  testPromptsAreBounded()
  testDisposeReleasesEveryMarker()
  testEveryPayloadIsClaimed()

  console.log('ok - terminalShellMarks')
})
