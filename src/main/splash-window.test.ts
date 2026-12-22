import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { test, vi } from 'vitest'

vi.mock('electron', () => ({ BrowserWindow: class {} }))

const { splashBackgroundColor, splashDevUrl, splashQuery } = await import('./splash-window')
const { channelForVersion } = await import('./update-channel-store')

test('a nightly build loads the splash with the nightly channel in its query', () => {
  const channel = channelForVersion('0.6.0-nightly.20260923.41')
  assert.deepEqual(splashQuery(channel), { channel: 'nightly' })
  assert.equal(splashDevUrl('http://localhost:5173/', channel), 'http://localhost:5173/splash.html?channel=nightly')
})

test('a stable build loads the splash exactly as before, with no query', () => {
  for (const version of ['0.5.2', '0.5.1-preview.20260923.7', '0.0.0']) {
    const channel = channelForVersion(version)
    assert.deepEqual(splashQuery(channel), {}, version)
    assert.equal(splashDevUrl('http://localhost:5173/', channel), 'http://localhost:5173/splash.html', version)
  }
})

// The document half of the contract. splash.html has no module graph to test
// through, so this reads it. The channel must be applied by a script that runs
// before <body> is parsed, so that the first paint is already the right plate.
// Each painting is a CSS background that only its own channel selects, so a
// launch never fetches the other.
test('splash.html picks its plate before the first paint', () => {
  const html = readFileSync(join(process.cwd(), 'src/renderer/splash.html'), 'utf8')
  const bodyAt = html.lastIndexOf('<body>')
  // The channel's script is a file of its own, so that the window's
  // Content-Security-Policy allows no inline script, and it is loaded in
  // <head>, ahead of the body.
  const channelScriptAt = html.indexOf('<script src="./splash-channel.js"></script>')
  assert.ok(channelScriptAt > 0 && channelScriptAt < bodyAt, 'the channel is read in <head>, ahead of the body')
  const channelScript = readFileSync(join(process.cwd(), 'src/renderer/public/splash-channel.js'), 'utf8')
  assert.ok(channelScript.includes("URLSearchParams(location.search).get('channel') === 'nightly'"))
  // Every script in the page is loaded from a file. None is written inline.
  const scriptTags = html.toLowerCase().split('<script').slice(1)
  assert.equal(scriptTags.length, 2)
  for (const tag of scriptTags) assert.ok(tag.startsWith(' src="./splash-'), 'each script is a file of its own')
  assert.match(html, /\n {6}body\s*\{[^}]*url\('\.\/src\/assets\/paintings\/splash\.webp'\)/)
  assert.match(
    html,
    /:root\[data-channel='nightly'\] body\s*\{[^}]*url\('\.\/src\/assets\/paintings\/splash-nightly\.webp'\)/,
  )
  assert.doesNotMatch(html, /<img /)
})

// The mark is written into the page, so that each block can move on its own.
// This keeps the copy honest: if Dog's blocks change, this fails until the
// plate follows.
test("the plate's mark is built from Dog's own blocks", () => {
  const html = readFileSync(join(process.cwd(), 'src/renderer/splash.html'), 'utf8')
  const dog = JSON.parse(readFileSync(join(process.cwd(), 'resources/brand/mascot/dog.json'), 'utf8')) as {
    blocks: Record<string, string>
    eyes: { open: { path: string } }
  }
  for (const path of [...Object.values(dog.blocks), dog.eyes.open.path]) assert.ok(html.includes(`d="${path}"`))
})

test("the window paints the plate's ground from its first frame", () => {
  const html = readFileSync(join(process.cwd(), 'src/renderer/splash.html'), 'utf8')
  for (const channel of ['stable', 'nightly'] as const) {
    assert.ok(html.includes(`--ground: ${splashBackgroundColor(channel)};`), channel)
  }
})
