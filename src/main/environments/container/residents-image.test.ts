import assert from 'node:assert/strict'
import { test } from 'vitest'

import { containerImage } from './container-image'
import { RESIDENTS_CHROME, residentsImage } from './residents-image'

// The image of the long-lived agents' container (docs/design/long-lived-agents.md).

const SERVER = { version: '0.4.0', digest: 'ab'.repeat(32) }

test('it starts with the lines of the chat image and ends with the server, so Docker shares and keeps the layers between', () => {
  const image = residentsImage(SERVER)
  assert.ok(image.dockerfile.startsWith(containerImage().dockerfile))
  assert.ok(image.dockerfile.startsWith(residentsImage().dockerfile))
  assert.deepEqual(image.server, SERVER)
  assert.match(image.dockerfile, /server\.cjs --version\)" && \[ "\$out" = '0\.4\.0' \]\n$/u)
  // Nothing runs as root after the browser is in.
  assert.equal(image.dockerfile.match(/^USER .*$/gmu)?.at(-1), 'USER node')
})

test('its tag is its own, and moves with the server', () => {
  const image = residentsImage(SERVER)
  assert.match(image.tag, /^builddog-agent:[a-f0-9]{12}$/u)
  assert.equal(residentsImage({ ...SERVER }).tag, image.tag)
  assert.notEqual(image.tag, containerImage(SERVER).tag)
  assert.notEqual(image.tag, residentsImage().tag)
  assert.notEqual(image.tag, residentsImage({ ...SERVER, version: '0.4.1' }).tag)
})

test('Chrome and agent-browser are pinned, and each download is checked before it is unpacked', () => {
  const added = residentsImage().dockerfile.slice(containerImage().dockerfile.length)
  const downloads = added.match(/curl [^\n]*https:\/\/[^\n]*/gu) ?? []
  assert.equal(downloads.length, 3)
  for (const line of downloads) assert.match(line, /\d+\.\d+\.\d+/u)
  assert.doesNotMatch(added, /latest|npm install/u)
  // One digest for each architecture of each program, and one for the package that both share.
  assert.equal(new Set(added.match(/\b[a-f0-9]{64}\b/gu)).size, 5)
  for (const step of added.split('\n\n').filter((each) => each.includes('curl ')))
    assert.ok(step.indexOf('sha256sum -c -') < step.search(/unzip -q|tar /u))
  assert.ok(added.includes(`${RESIDENTS_CHROME} --version`))
  assert.ok(added.includes(`ENV BUILDDOG_RESIDENTS_CHROME=${RESIDENTS_CHROME}\n`))
})
