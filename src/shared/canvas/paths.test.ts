import assert from 'node:assert/strict'

import {
  DEFAULT_CANVAS_BOARD_PATH,
  canvasBoardId,
  canvasBoardIsInStore,
  canvasBoardKeyPath,
  canvasBoardName,
  canvasPathIsCaseInsensitive,
  isCanvasStoreKey,
  normalizeCanvasPath,
  parseCanvasBoardId,
} from './paths'
import { test } from 'vitest'

test('paths', async () => {
  function run(name: string, body: () => void): void {
    try {
      body()
      console.log(`ok - ${name}`)
    } catch (error) {
      console.error(`not ok - ${name}`)
      throw error
    }
  }

  function accepted(input: string): string {
    const result = normalizeCanvasPath(input)
    assert.equal(result.ok, true, `expected ${input} to be accepted`)
    return result.ok ? result.value : ''
  }

  function rejected(input: string): string {
    const result = normalizeCanvasPath(input)
    assert.equal(result.ok, false, `expected ${input} to be refused`)
    if (result.ok) return ''
    assert.equal(result.error.code, 'invalid_path')
    return result.error.message
  }

  run('normalizeCanvasPath accepts the four spellings a caller uses', () => {
    const table: Array<[string, string]> = [
      ['arch', 'arch.excalidraw'],
      ['arch.excalidraw', 'arch.excalidraw'],
      ['diagrams/arch.excalidraw', 'diagrams/arch.excalidraw'],
      ['docs/x/flow.excalidraw', 'docs/x/flow.excalidraw'],
      ['docs/x/flow', 'docs/x/flow.excalidraw'],
      ['  arch  ', 'arch.excalidraw'],
      ['./diagrams/arch.excalidraw', 'diagrams/arch.excalidraw'],
      ['diagrams//arch.excalidraw', 'diagrams/arch.excalidraw'],
    ]
    for (const [input, expected] of table) assert.equal(accepted(input), expected, input)
  })

  run('normalizeCanvasPath folds a Windows separator to posix', () => {
    assert.equal(accepted('docs\\x\\flow.excalidraw'), 'docs/x/flow.excalidraw')
    assert.equal(accepted('diagrams\\arch'), 'diagrams/arch.excalidraw')
  })

  run('normalizeCanvasPath is idempotent', () => {
    const once = accepted('arch')
    assert.equal(accepted(once), once)
  })

  run('normalizeCanvasPath refuses anything that could leave the project', () => {
    const table = [
      '',
      '   ',
      '/etc/passwd',
      '/diagrams/arch.excalidraw',
      'C:/diagrams/arch.excalidraw',
      'c:\\diagrams\\arch.excalidraw',
      '../secrets.excalidraw',
      'diagrams/../../secrets.excalidraw',
      '.git/arch.excalidraw',
      'node_modules/pkg/arch.excalidraw',
      'a/node_modules/arch.excalidraw',
      '.excalidraw',
      'notes.md',
      'arch.json',
      'arch.excalidraw.bak',
    ]
    for (const input of table) assert.ok(rejected(input).length > 0, input)
  })

  run('normalizeCanvasPath refuses a NUL byte', () => {
    const message = rejected(`arch${String.fromCharCode(0)}.excalidraw`)
    assert.match(message, /NUL/)
  })

  run('canvasBoardName strips the folder and the extension', () => {
    assert.equal(canvasBoardName('diagrams/arch.excalidraw'), 'arch')
    assert.equal(canvasBoardName('docs/x/flow.excalidraw'), 'flow')
    assert.equal(canvasBoardName('arch'), 'arch')
  })

  run('the default board is the store board called canvas', () => {
    assert.equal(DEFAULT_CANVAS_BOARD_PATH, 'canvas.excalidraw')
    assert.equal(accepted('canvas'), DEFAULT_CANVAS_BOARD_PATH)
  })

  run('the forbidden folders are refused however they are spelled', () => {
    // Two of the three platforms read `.GIT` and `.git` as one folder, so a guard
    // that only catches the lower-case spelling is a guard a caller walks around.
    for (const input of ['.GIT/arch.excalidraw', '.Git/arch.excalidraw', 'Node_Modules/pkg/arch.excalidraw']) {
      assert.match(rejected(input), /must not lead through/, input)
    }
  })

  run('the extension is accepted in any case, and never respelled', () => {
    assert.equal(accepted('diagrams/Arch.EXCALIDRAW'), 'diagrams/Arch.EXCALIDRAW')
    assert.equal(accepted('diagrams/arch.Excalidraw'), 'diagrams/arch.Excalidraw')
    assert.ok(rejected('.EXCALIDRAW').length > 0, 'the extension alone is still not a name')
  })

  run('a board key folds the case exactly where the filesystem does', () => {
    assert.equal(canvasPathIsCaseInsensitive('darwin'), true)
    assert.equal(canvasPathIsCaseInsensitive('win32'), true)
    assert.equal(canvasPathIsCaseInsensitive('linux'), false)

    const upper = 'diagrams/Arch.excalidraw'
    const lower = 'diagrams/arch.excalidraw'
    assert.equal(canvasBoardKeyPath(upper, 'darwin'), canvasBoardKeyPath(lower, 'darwin'))
    assert.notEqual(canvasBoardKeyPath(upper, 'linux'), canvasBoardKeyPath(lower, 'linux'))
    assert.equal(canvasBoardKeyPath(upper, 'linux'), upper, 'the key is the path itself where case counts')
  })

  run('a bare name names a board in the app store, and a folder names the project', () => {
    assert.equal(DEFAULT_CANVAS_BOARD_PATH, 'canvas.excalidraw')
    assert.equal(canvasBoardIsInStore(accepted('arch')), true)
    assert.equal(canvasBoardIsInStore(accepted('./arch.excalidraw')), true, 'a leading ./ is still a bare name')
    assert.equal(canvasBoardIsInStore('diagrams/arch.excalidraw'), false)
    assert.equal(canvasBoardIsInStore('.sprintengine/canvas/arch.excalidraw'), false, 'no project folder is the store')
    assert.equal(canvasBoardIsInStore('docs\\arch.excalidraw'), false)
  })

  console.log('canvas paths tests passed')
})

test('a board id names a store and a path, and nothing that merely looks like one', () => {
  const store = `ws_${'0'.repeat(24)}`
  assert.equal(canvasBoardId(store, 'arch.excalidraw'), `canvas://${store}/arch.excalidraw`)
  assert.deepEqual(parseCanvasBoardId(`canvas://${store}/arch`), {
    ok: true,
    value: { store, path: 'arch.excalidraw' },
  })
  assert.deepEqual(parseCanvasBoardId(`canvas://${store}/diagrams/arch.excalidraw`), {
    ok: true,
    value: { store, path: 'diagrams/arch.excalidraw' },
  })
  // Without the scheme it is still an id: read as a path it would land in the repository.
  assert.deepEqual(parseCanvasBoardId(`${store}/arch`), { ok: true, value: { store, path: 'arch.excalidraw' } })
  // Ordinary names and paths are not ids.
  assert.equal(parseCanvasBoardId('arch'), null)
  assert.equal(parseCanvasBoardId('docs/arch.excalidraw'), null)
  assert.equal(parseCanvasBoardId('ws_short/arch'), null)
  // Anything that claims the scheme is an id or a refusal, never a path.
  for (const bad of ['canvas://elsewhere/arch', `canvas://${store}`, `canvas://${store}/../arch`]) {
    const parsed = parseCanvasBoardId(bad)
    assert.equal(parsed?.ok, false, bad)
  }
})

test('a store key is exactly the shape the hash makes', () => {
  assert.equal(isCanvasStoreKey(`ws_${'a'.repeat(24)}`), true)
  for (const bad of ['ws_x', `ws_${'A'.repeat(24)}`, `../ws_${'a'.repeat(24)}`, '', null, 7]) {
    assert.equal(isCanvasStoreKey(bad), false)
  }
})
