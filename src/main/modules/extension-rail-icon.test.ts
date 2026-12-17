import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { test } from 'vitest'

import { EXTENSION_MANIFEST_SINCE } from '../../../packages/extension-sdk/src/extension-manifest'
import { keepTestApprovalsIn } from '../../../tests/studio-database'
import { createModuleLifecycle } from './module-lifecycle'
import { createModuleRegistryMirror } from './registry-mirror'
import { NO_EXTENSION_RUN } from './third-party-module-view'

// A door's glyph on the app rail (`railIcon`): Studio refuses an extension
// whose glyph is missing, too large or not an SVG image when it installs it,
// and serves an approved one's glyph as a data URL for an `<img>`, held to
// the bytes it was verified with, never as a path and never as markup that a
// window would put in its page.

const KEY = 'local.tides'
const SVG =
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16"><circle cx="8" cy="8" r="6" fill="#2f7fe0"/></svg>'

function folderWith(railIcon: string | null): string {
  const folder = mkdtempSync(join(tmpdir(), 'rail-icon-'))
  mkdirSync(join(folder, 'dist'), { recursive: true })
  mkdirSync(join(folder, 'assets'), { recursive: true })
  writeFileSync(join(folder, 'dist', 'tides.js'), "export function mount(root) { root.textContent = 'Tides' }\n")
  if (railIcon !== null) writeFileSync(join(folder, 'assets', 'tides.svg'), railIcon)
  writeFileSync(
    join(folder, 'extension.json'),
    JSON.stringify({
      manifestVersion: 1,
      id: 'tides',
      version: '1.0.0',
      engines: { studio: `>=${EXTENSION_MANIFEST_SINCE}` },
      tier: 'ui',
      name: 'Tides',
      contributes: {
        doors: [
          { id: 'tides', title: 'Tides', entry: 'dist/tides.js', railIcon: 'assets/tides.svg' },
          { id: 'charts', title: 'Charts', entry: 'dist/tides.js' },
        ],
      },
    }),
  )
  return folder
}

function setUp() {
  const dataDir = realpathSync(mkdtempSync(join(tmpdir(), 'rail-icon-data-')))
  keepTestApprovalsIn(dataDir)
  const lifecycle = createModuleLifecycle({
    dataDir,
    moduleRoot: () => join(dataDir, 'extensions'),
    view: () => null,
    applyEnablement: async () => ({ ok: true }),
    changed: () => {},
    run: () => NO_EXTENSION_RUN,
    registry: createModuleRegistryMirror(),
  })
  return { dataDir, lifecycle }
}

async function installApproved(lifecycle: ReturnType<typeof setUp>['lifecycle'], folder: string): Promise<void> {
  const installed = await lifecycle.install(folder)
  assert.ok(installed.ok, installed.ok ? '' : installed.message)
  const pending = (await lifecycle.installed()).modules.find((view) => view.manifest.id === KEY)!
  assert.ok(pending.approval.state === 'pending')
  assert.deepEqual(await lifecycle.approve(KEY, pending.approval.fingerprint), { ok: true })
}

test('an approved door’s rail glyph is served as an SVG data URL, never as a path', async () => {
  const { lifecycle } = setUp()
  const folder = folderWith(SVG)
  await installApproved(lifecycle, folder)

  const served = await lifecycle.content({ moduleId: KEY, kind: 'railIcon', id: 'tides' })
  assert.ok(served.ok, served.ok ? '' : served.message)
  assert.ok(served.content.kind === 'railIcon')
  assert.ok(served.content.src.startsWith('data:image/svg+xml;base64,'))
  assert.equal(
    Buffer.from(served.content.src.slice('data:image/svg+xml;base64,'.length), 'base64').toString('utf8'),
    SVG,
    'the image as the extension ships it, in its own colours',
  )
  assert.equal(JSON.stringify(served).includes(folder), false, 'never a path on this disk')

  const contributions = await lifecycle.contributions()
  assert.equal(
    contributions.extensions[0]?.extension.contributes.doors[0]?.railIcon,
    'assets/tides.svg',
    'clients learn which doors stand on the rail from what the extension declares',
  )

  const none = await lifecycle.content({ moduleId: KEY, kind: 'railIcon', id: 'charts' })
  assert.equal(none.ok, false, 'a door without a rail glyph has none to serve')
  if (!none.ok) assert.match(none.message, /no door "charts" with a glyph for the app rail/)
})

test('a rail glyph changed after the approval is not served', async () => {
  const { dataDir, lifecycle } = setUp()
  await installApproved(lifecycle, folderWith(SVG))
  writeFileSync(join(dataDir, 'extensions', KEY, 'assets', 'tides.svg'), SVG.replace('#2f7fe0', '#e0532f'))
  const served = await lifecycle.content({ moduleId: KEY, kind: 'railIcon', id: 'tides' })
  // Studio sees that the files no longer match what was approved, so nothing
  // of the extension is served until the person approves it again.
  assert.equal(served.ok, false)
  if (!served.ok) assert.match(served.message, /may not run as it is now|changed after the extension was verified/)
})

test('a rail glyph that is missing, too large or not an SVG image is refused at install', async () => {
  const cases: Array<[string | null, RegExp]> = [
    [null, /missing or too large/],
    [`<svg xmlns="http://www.w3.org/2000/svg">${' '.repeat(33 * 1024)}</svg>`, /missing or too large/],
    ['<html><body>not a picture</body></html>', /not an SVG image/],
  ]
  for (const [railIcon, pattern] of cases) {
    const { lifecycle } = setUp()
    const installed = await lifecycle.install(folderWith(railIcon))
    assert.equal(installed.ok, false)
    if (installed.ok) continue
    const issue = installed.issues?.find((candidate) => candidate.path === 'contributes.doors[0].railIcon')
    assert.ok(issue, JSON.stringify(installed))
    assert.match(issue.message, pattern)
  }
})
