import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { existsSync, mkdtempSync, readFileSync } from 'node:fs'
import { mkdir, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'vitest'

import {
  checksumFor,
  ghReleaseAssetName,
  installForgeCli,
  isGitHubReleaseUrl,
  type ForgeInstallDeps,
} from './forge-cli-install'
import type { RunOutcome } from './process-run'

const ran = (outcome: Partial<RunOutcome> = {}): RunOutcome => ({
  code: 0,
  stdout: '',
  stderr: '',
  timedOut: false,
  ...outcome,
})

function deps(overrides: Partial<ForgeInstallDeps>): ForgeInstallDeps {
  return {
    platform: 'darwin',
    arch: 'arm64',
    findBrew: async () => null,
    run: async () => ran(),
    toolDir: () => null,
    fetch: async () => {
      throw new Error('no network in this test')
    },
    ...overrides,
  }
}

test("gh's release for this computer, its checksum, and only GitHub's own downloads", () => {
  assert.equal(ghReleaseAssetName('darwin', 'arm64', '2.106.1'), 'gh_2.106.1_macOS_arm64.zip')
  assert.equal(ghReleaseAssetName('darwin', 'x64', '2.106.1'), 'gh_2.106.1_macOS_amd64.zip')
  assert.equal(ghReleaseAssetName('linux', 'arm64', '2.106.1'), 'gh_2.106.1_linux_arm64.tar.gz')
  assert.equal(ghReleaseAssetName('win32', 'x64', '2.106.1'), null)
  assert.equal(ghReleaseAssetName('linux', 'ia32', '2.106.1'), null)

  const sum = 'a'.repeat(64)
  assert.equal(checksumFor(`${'b'.repeat(64)}  other.zip\n${sum.toUpperCase()}  gh.zip\n`, 'gh.zip'), sum)
  assert.equal(checksumFor(`${sum}  gh.zip.sig\n`, 'gh.zip'), null)

  assert.equal(isGitHubReleaseUrl('https://github.com/cli/cli/releases/download/v1.0.0/gh.zip'), true)
  assert.equal(isGitHubReleaseUrl('http://github.com/cli/cli/releases/download/v1.0.0/gh.zip'), false)
  assert.equal(isGitHubReleaseUrl('https://example.com/cli/cli/releases/download/v1.0.0/gh.zip'), false)
  assert.equal(isGitHubReleaseUrl('https://github.com/acme/cli/releases/download/v1.0.0/gh.zip'), false)
})

test('with Homebrew, Homebrew installs the tool and is asked nothing', async () => {
  const calls: Array<{ file: string; args: string[]; env: NodeJS.ProcessEnv }> = []
  const result = await installForgeCli(
    'glab',
    deps({
      findBrew: async () => '/opt/homebrew/bin/brew',
      run: async (file, args, options) => {
        calls.push({ file, args, env: options.env })
        return ran()
      },
    }),
  )
  assert.deepEqual(result, { ok: true })
  assert.deepEqual(calls[0]?.args, ['install', 'glab'])
  assert.equal(calls[0]?.env.NONINTERACTIVE, '1')

  const failed = await installForgeCli(
    'gh',
    deps({
      findBrew: async () => '/opt/homebrew/bin/brew',
      run: async () => ran({ code: 1, stderr: 'Error: no space' }),
    }),
  )
  assert.deepEqual(failed, { ok: false, reason: 'failed', message: 'Homebrew could not install it: Error: no space' })
})

test('without Homebrew, only gh is installed for the person; the others are theirs to install', async () => {
  const tea = await installForgeCli('tea', deps({}))
  assert.equal(tea.ok, false)
  assert.equal(!tea.ok && tea.reason, 'manual')
  const noFolder = await installForgeCli('gh', deps({ toolDir: () => null }))
  assert.equal(!noFolder.ok && noFolder.reason, 'manual')
})

/** A release whose archive is a real tar.gz with `gh_<v>_linux_arm64/bin/gh` in it. */
async function fakeRelease(sumsFor: (archive: Buffer) => string): Promise<{ fetch: typeof fetch; work: string }> {
  const work = mkdtempSync(join(tmpdir(), 'forge-install-'))
  const stem = 'gh_9.9.9_linux_arm64'
  await mkdir(join(work, 'src', stem, 'bin'), { recursive: true })
  await writeFile(join(work, 'src', stem, 'bin', 'gh'), '#!/bin/sh\necho gh\n')
  const { spawnSync } = await import('node:child_process')
  spawnSync('tar', ['-czf', join(work, `${stem}.tar.gz`), '-C', join(work, 'src'), stem])
  const archive = readFileSync(join(work, `${stem}.tar.gz`))
  const base = 'https://github.com/cli/cli/releases/download/v9.9.9'
  const release = {
    tag_name: 'v9.9.9',
    assets: [
      { name: `${stem}.tar.gz`, browser_download_url: `${base}/${stem}.tar.gz` },
      { name: 'gh_9.9.9_checksums.txt', browser_download_url: `${base}/gh_9.9.9_checksums.txt` },
    ],
  }
  const fetchStub = (async (input: string | URL | Request) => {
    const url = String(input)
    if (url.includes('api.github.com')) return new Response(JSON.stringify(release))
    if (url.endsWith('.tar.gz')) return new Response(new Uint8Array(archive))
    return new Response(sumsFor(archive))
  }) as typeof fetch
  return { fetch: fetchStub, work }
}

test("without Homebrew, gh's release is checked against GitHub's checksum and put in the app's tool folder", async () => {
  const { fetch, work } = await fakeRelease(
    (archive) => `${createHash('sha256').update(archive).digest('hex')}  gh_9.9.9_linux_arm64.tar.gz\n`,
  )
  const toolDir = join(work, 'bin')
  const { runSpawnDescriptor } = await import('./process-run')
  const result = await installForgeCli(
    'gh',
    deps({
      platform: 'linux',
      fetch,
      toolDir: () => toolDir,
      run: (file, args, options) => runSpawnDescriptor({ file, args }, options),
    }),
  )
  assert.deepEqual(result, { ok: true })
  assert.equal(readFileSync(join(toolDir, 'gh'), 'utf8'), '#!/bin/sh\necho gh\n')
})

test('a download that does not match the published checksum is thrown away', async () => {
  const { fetch, work } = await fakeRelease(() => `${'0'.repeat(64)}  gh_9.9.9_linux_arm64.tar.gz\n`)
  const toolDir = join(work, 'bin')
  const result = await installForgeCli('gh', deps({ platform: 'linux', fetch, toolDir: () => toolDir }))
  assert.equal(!result.ok && result.reason, 'failed')
  assert.match(!result.ok ? result.message : '', /checksum/u)
  assert.equal(existsSync(join(toolDir, 'gh')), false)
})
