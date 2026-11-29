import assert from 'node:assert/strict'
import { mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'vitest'

import { renderArtifactsReadme, writeArtifactsSite } from './artifact-site'

const settings = { repository: 'acme/artifacts', siteUrl: 'https://acme.github.io/artifacts/' }
const template = { index: '<html data-studio-artifacts-site></html>', viewer: '<html></html>', assets: new Map() }

async function siteWithReadme(readme: string): Promise<string> {
  const checkout = await mkdtemp(join(tmpdir(), 'artifact-site-'))
  await writeFile(join(checkout, 'README.md'), readme)
  await writeArtifactsSite(checkout, template, settings)
  return readFile(join(checkout, 'README.md'), 'utf8')
}

test('the README the app writes names it BuildDog and carries its marker', () => {
  const readme = renderArtifactsReadme(settings)
  assert.match(readme, /published by agents in BuildDog/)
  assert.match(readme, /<!-- Written by BuildDog; edit it and BuildDog leaves it alone\. -->/)
  assert.doesNotMatch(readme, /SprintEngine/)
})

test('a README an older build wrote is still the app’s, and is rewritten under the new name', async () => {
  const old = [
    '# Artifacts',
    '',
    'Pages, mockups and prototypes published by agents in SprintEngine Studio, to open from any device.',
    '',
    '<!-- Written by SprintEngine Studio; edit it and Studio leaves it alone. -->',
    '',
  ].join('\n')
  assert.equal(await siteWithReadme(old), renderArtifactsReadme(settings))
})

test('a README a build called Code Dog wrote is still the app’s', async () => {
  const old = '# Artifacts\n\n<!-- Written by Code Dog; edit it and Code Dog leaves it alone. -->\n'
  assert.equal(await siteWithReadme(old), renderArtifactsReadme(settings))
})

test('a README a build called Build Dog wrote is still the app’s', async () => {
  const old = '# Artifacts\n\n<!-- Written by Build Dog; edit it and Build Dog leaves it alone. -->\n'
  assert.equal(await siteWithReadme(old), renderArtifactsReadme(settings))
})

test('a README a person wrote is left alone', async () => {
  const theirs = '# Our pages\n\nKept by hand.\n'
  assert.equal(await siteWithReadme(theirs), theirs)
})
