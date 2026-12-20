import assert from 'node:assert/strict'
import { test } from 'vitest'

import type { TerminalSessionSnapshot } from '../../../../../shared/electron-api'
import { pairedShellPaints, shouldSendTerminalPaintVisibility, type PairedShellLayer } from './terminalPaintVisibility'

const base = { lastSent: undefined, mainVisible: false, paneMounted: true, paneAttachedHidden: false }

test('a change of what the window wants is always sent', () => {
  assert.equal(shouldSendTerminalPaintVisibility({ ...base, shouldPaint: true, lastSent: false }), true)
  assert.equal(shouldSendTerminalPaintVisibility({ ...base, shouldPaint: false }), true)
})

test('nothing is sent while main already agrees', () => {
  assert.equal(
    shouldSendTerminalPaintVisibility({ ...base, shouldPaint: true, lastSent: true, mainVisible: true }),
    false,
  )
  assert.equal(shouldSendTerminalPaintVisibility({ ...base, shouldPaint: false, lastSent: false }), false)
})

// A pane that mounted in an inactive workspace told main it was on screen.
// Main keeps feeding it — and waiting on its acks — until it is told otherwise.
test('a pane of this window that main reports painted, and should not be, is hidden again', () => {
  assert.equal(
    shouldSendTerminalPaintVisibility({ ...base, shouldPaint: false, lastSent: false, mainVisible: true }),
    true,
  )
  assert.equal(
    shouldSendTerminalPaintVisibility({
      ...base,
      shouldPaint: false,
      lastSent: false,
      mainVisible: true,
      paneMounted: false,
    }),
    false,
    'another window’s pane is that window’s to say: two windows never take turns overruling each other',
  )
})

test('a hidden pane is shown again only once it has attached reporting itself hidden', () => {
  assert.equal(
    shouldSendTerminalPaintVisibility({ ...base, shouldPaint: true, lastSent: true, paneAttachedHidden: true }),
    true,
    'it read its window as hidden, in a state this manager never rendered',
  )
  assert.equal(
    shouldSendTerminalPaintVisibility({ ...base, shouldPaint: true, lastSent: true }),
    false,
    'a pane between mount and attach (a remount) is left to its attach: shown now, it would get live output ahead of its replay',
  )
})

// The shells of a paired desktop's chat held here run on that desktop. Its
// own server is told to stop sending one while its layer is hidden, and to
// send it again when the layer is in front, as this window's own are.

const shell = (sessionId: string, over: Partial<TerminalSessionSnapshot> = {}): TerminalSessionSnapshot =>
  ({
    sessionId,
    kind: 'terminal',
    terminalId: sessionId.replace(/^terminal-/, ''),
    processAlive: true,
    suspended: false,
    visible: true,
    workspaceId: 'chat-there',
    activity: { kind: 'idle', since: 1 },
    lastOutputAt: null,
    lastInputAt: null,
    startedAt: 0,
    ...over,
  }) as TerminalSessionSnapshot

const route = 'tailnet:pair-1'
const layers: PairedShellLayer[] = [{ layerId: 'layer-1', server: { target: { route }, chatId: 'chat-there' } }]
const paired = (over: Partial<Parameters<typeof pairedShellPaints>[0]> = {}) =>
  pairedShellPaints({
    layers,
    sessionsByRoute: new Map([[route, [shell('terminal-a')]]]),
    paintingLayerId: null,
    applied: new Map(),
    paneMounted: () => true,
    paneAttachedHidden: () => false,
    ...over,
  })

test("a paired chat's shell is hidden while its layer is not in front, and shown when it is", () => {
  const key = `${route}\nterminal-a`
  const hidden = paired({ paintingLayerId: 'another-layer' })
  assert.deepEqual(hidden.paints, [{ layerId: 'layer-1', sessionId: 'terminal-a', key, visible: false }])
  assert.deepEqual([...hidden.keys], [key])
  // Its server already said it is hidden, and this window sent that: nothing more.
  const settled = paired({
    paintingLayerId: 'another-layer',
    applied: new Map([[key, false]]),
    sessionsByRoute: new Map([[route, [shell('terminal-a', { visible: false })]]]),
  })
  assert.deepEqual(settled.paints, [])
  const shown = paired({ paintingLayerId: 'layer-1', applied: new Map([[key, false]]) })
  assert.deepEqual(shown.paints, [{ layerId: 'layer-1', sessionId: 'terminal-a', key, visible: true }])
})

test("only a paired chat's own shells that a pane here draws are told", () => {
  const result = paired({
    sessionsByRoute: new Map([
      [
        route,
        [
          shell('terminal-a'),
          // Not drawn in this window: it may be on screen in that machine's own window.
          shell('terminal-b'),
          // Another chat's shell there, and an agent of this chat's.
          shell('terminal-c', { workspaceId: 'another-chat' }),
          shell('agent-d', { kind: 'agent' }),
        ],
      ],
    ]),
    paneMounted: (sessionId) => sessionId !== 'terminal-b',
  })
  assert.deepEqual(
    result.paints.map((paint) => paint.sessionId),
    ['terminal-a'],
  )
})
