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
// Each plate is the website's own ground, and each hound is a CSS background
// that only its own channel selects, so a launch never fetches the other.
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
  assert.match(html, /--hero: radial-gradient\(120% 90% at 22% 0%, #ff8246, #f84924 46%, #dc3219\)/)
  assert.match(
    html,
    /--paper: repeating-linear-gradient\(45deg, rgba\(25, 13, 8, 0\.04\) 0 1px, transparent 1px 12px\) #f5eddc/,
  )
  assert.match(html, /:root\[data-channel='nightly'\] body\s*\{[^}]*background: var\(--paper\)/)
  assert.match(html, /url\('\.\.\/\.\.\/resources\/brand\/hound-pressed-on-orange\.svg'\)/)
  // The nightly plate is the nightly icon: the same black hound pressed into the cream.
  assert.match(
    html,
    /:root\[data-channel='nightly'\] \.mark\s*\{[^}]*url\('\.\.\/\.\.\/resources\/brand\/hound-pressed-on-cream\.svg'\)/,
  )
  assert.doesNotMatch(html, /<img /)
})

// The plate's grounds are copied from the website rather than imported, so
// this keeps the copy honest: if the website's hero or its cream changes,
// this fails until the plate follows.
test("the plate's grounds are the website's", () => {
  const site = (file: string) => readFileSync(join(process.cwd(), 'website/public', file), 'utf8')
  assert.ok(site('index.html').includes('radial-gradient(120% 90% at 22% 0%, #ff8246, #f84924 46%, #dc3219)'))
  assert.ok(
    site('arch.css').includes('repeating-linear-gradient(45deg, rgba(25, 13, 8, 0.04) 0 1px, transparent 1px 12px)'),
  )
  assert.match(site('index.html'), /--paper: #f5eddc;/)
})

test("the window paints the plate's ground from its first frame", () => {
  assert.equal(splashBackgroundColor('stable'), '#f84924')
  assert.equal(splashBackgroundColor('nightly'), '#f5eddc')
})
