import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'vitest'

import { parseServerArgs } from '../main'
import {
  defaultPolicyShowDataDirs,
  runPolicyCheck,
  runPolicyShow,
  runPolicyTemplates,
  type PolicyCheckDeps,
} from './policy-commands'
import { ManagedPolicyError, policyFingerprint, readMachinePolicy, type MachinePolicy } from './policy-source'
import { validateManagedPolicy } from '../../shared/policy/policy-validate'

function collect(): { lines: string[]; line: (text: string) => void } {
  const lines: string[] = []
  return { lines, line: (text) => lines.push(text) }
}

function files(texts: Record<string, string>, platform: NodeJS.Platform = 'linux'): PolicyCheckDeps {
  return {
    platform,
    readText: async (path) => {
      const text = texts[path]
      if (text === undefined) throw new Error('no such file')
      return text
    },
    run: async () => ({ code: 1, stdout: '' }),
  }
}

const good = { version: 1, organization: 'Example Organisation', limits: { containers: { enabled: false } } }

test('policy check accepts a valid policy and prints its fingerprint', async () => {
  const output = collect()
  const code = await runPolicyCheck(
    '/policies/good.json',
    output,
    files({ '/policies/good.json': JSON.stringify(good) }),
  )
  assert.equal(code, 0)
  const checked = validateManagedPolicy(good)
  assert.ok(checked.ok)
  assert.match(output.lines.join('\n'), new RegExp(policyFingerprint(checked.policy), 'u'))
})

test('policy check warns when the mirror of the extension catalogue names a file, and still accepts the policy', async () => {
  const check = async (url: string) => {
    const output = collect()
    const policy = { ...good, limits: { feeds: { extensionCatalogue: { url } } } }
    const code = await runPolicyCheck('/policies/p.json', output, files({ '/policies/p.json': JSON.stringify(policy) }))
    assert.equal(code, 0, 'a policy that is valid stays valid')
    return output.lines.join('\n')
  }
  assert.match(
    await check('https://mirror.example.com/extensions/official.json'),
    /limits\.feeds\.extensionCatalogue\.url: .*folder/u,
  )
  assert.doesNotMatch(await check('https://mirror.example.com/extensions/'), /extensionCatalogue/u)
  assert.doesNotMatch(await check('https://mirror.example.com/v1.2/extensions'), /extensionCatalogue/u)
})

test('policy check names each problem by its path and fails', async () => {
  const output = collect()
  const code = await runPolicyCheck(
    '/policies/bad.json',
    output,
    files({
      '/policies/bad.json': JSON.stringify({ version: 1, limits: { containers: { enabled: 'no' }, teleport: {} } }),
    }),
  )
  assert.equal(code, 1)
  const text = output.lines.join('\n')
  assert.match(text, /organization: /u)
  assert.match(text, /limits\.containers\.enabled: /u)
  assert.match(text, /limits\.teleport: /u)
})

test('policy check fails on a file that is not JSON or cannot be read', async () => {
  assert.equal(await runPolicyCheck('/policies/x.json', collect(), files({ '/policies/x.json': '{' })), 1)
  assert.equal(await runPolicyCheck('/policies/missing.json', collect(), files({})), 1)
})

test('policy check reads the payload of a macOS profile through plutil', async () => {
  const profile = {
    PayloadType: 'Configuration',
    PayloadContent: [{ PayloadType: 'com.sprintengine.studio', PayloadUUID: 'x', PayloadVersion: 1, ...good }],
  }
  const output = collect()
  const code = await runPolicyCheck('/policies/p.mobileconfig', output, {
    ...files({}, 'darwin'),
    run: async () => ({ code: 0, stdout: JSON.stringify(profile) }),
  })
  assert.equal(code, 0, output.lines.join('\n'))
  assert.equal(await runPolicyCheck('/policies/p.mobileconfig', collect(), files({}, 'linux')), 1)
})

const managed: MachinePolicy = {
  state: 'managed',
  policy: { version: 1, organization: 'Example Organisation' },
  source: { kind: 'linux-file', location: '/etc/builddog/policy.json' },
  fingerprint: 'aaaaaaaaaaaaaaaa',
}

test('policy show says whether the running app loaded the installed policy', async () => {
  const holder = { role: 'server' as const, pid: 42, hostname: 'build-box', startedAt: '2026-12-18T10:00:00.000Z' }
  const show = async (record: { fingerprint: string | null; at: string } | null, policy: MachinePolicy = managed) => {
    const output = collect()
    const code = await runPolicyShow(['/data'], output, {
      readPolicy: async () => policy,
      holder: () => holder,
      loaded: async () => (record ? { pid: 42, ...record } : null),
    })
    return { code, text: output.lines.join('\n') }
  }
  assert.match(
    (await show({ fingerprint: 'aaaaaaaaaaaaaaaa', at: '2026-12-18T10:00:01.000Z' })).text,
    /loaded this policy/u,
  )
  assert.match((await show({ fingerprint: null, at: '2026-12-18T10:00:01.000Z' })).text, /without a policy/u)
  assert.match(
    (await show({ fingerprint: 'bbbbbbbbbbbbbbbb', at: '2026-12-18T10:00:01.000Z' })).text,
    /different policy/u,
  )
  assert.match(
    (await show({ fingerprint: 'bbbbbbbbbbbbbbbb', at: '2026-12-18T10:00:01.000Z' }, { state: 'unmanaged' })).text,
    /since been removed/u,
  )
  // A record from an earlier run says nothing about this one.
  assert.match(
    (await show({ fingerprint: 'aaaaaaaaaaaaaaaa', at: '2026-12-18T09:00:00.000Z' })).text,
    /has not recorded/u,
  )
  assert.match((await show(null)).text, /has not recorded/u)
})

test('policy show says when nothing runs, and fails on a policy that would stop the app', async () => {
  const idle = collect()
  assert.equal(
    await runPolicyShow(['/data'], idle, {
      readPolicy: async () => managed,
      holder: () => null,
      loaded: async () => null,
    }),
    0,
  )
  assert.match(idle.lines.join('\n'), /not running/u)
  const broken = collect()
  assert.equal(
    await runPolicyShow(['/data'], broken, {
      readPolicy: async () => {
        throw new ManagedPolicyError('/etc/builddog/policy.json', [{ path: 'version', message: 'too new' }])
      },
      holder: () => null,
      loaded: async () => null,
    }),
    1,
  )
  assert.match(broken.lines.join('\n'), /will not start/u)
})

test('policy show finds no policy in a registry key that holds only empty keys', async () => {
  const key = 'HKEY_LOCAL_MACHINE\\SOFTWARE\\Policies\\BuildDog\\limits'
  const output = collect()
  const code = await runPolicyShow(['/data'], output, {
    readPolicy: () =>
      readMachinePolicy({
        platform: 'win32',
        inspect: async () => null,
        readText: async () => '',
        run: async () => ({ code: 0, stdout: `\r\n${key}\r\n\r\n` }),
        userName: () => 'dev',
      }),
    holder: () => null,
    loaded: async () => null,
  })
  assert.equal(code, 0)
  const without = collect()
  await runPolicyShow(['/data'], without, {
    readPolicy: async () => ({ state: 'unmanaged' }),
    holder: () => null,
    loaded: async () => null,
  })
  assert.deepEqual(output.lines, without.lines)
})

test('policy show looks in the desktop app’s data folder and the server’s', () => {
  assert.deepEqual(defaultPolicyShowDataDirs({ platform: 'darwin', env: {}, home: '/Users/dev' }), [
    '/Users/dev/Library/Application Support/BuildDog',
    '/Users/dev/.local/share/builddog/data',
  ])
  assert.deepEqual(defaultPolicyShowDataDirs({ platform: 'linux', env: {}, home: '/home/dev' }), [
    '/home/dev/.config/builddog',
    '/home/dev/.local/share/builddog/data',
  ])
})

test('policy templates writes every template', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'policy-templates-'))
  const output = collect()
  assert.equal(await runPolicyTemplates(dir, output), 0)
  for (const name of [
    'com.sprintengine.studio.mobileconfig',
    'BuildDog.admx',
    'en-US/BuildDog.adml',
    'BuildDog.reg',
    'policy.json',
  ])
    assert.ok(readFileSync(join(dir, name)).length > 0, name)
  assert.equal(await runPolicyCheck(join(dir, 'policy.json'), collect()), 0)
})

test('the server CLI parses the policy commands', () => {
  assert.deepEqual(parseServerArgs(['policy', 'check', 'p.json'], {}), { kind: 'policy-check', file: 'p.json' })
  assert.deepEqual(parseServerArgs(['policy', 'templates', 'out'], {}), { kind: 'policy-templates', dir: 'out' })
  const show = parseServerArgs(['policy', 'show', '--data-dir', '/data'], {})
  assert.deepEqual(show, { kind: 'policy-show', dataDirs: ['/data'] })
  assert.throws(() => parseServerArgs(['policy'], {}), /policy takes/u)
  assert.throws(() => parseServerArgs(['policy', 'check'], {}), /policy takes/u)
  assert.throws(() => parseServerArgs(['policy', 'show', 'extra'], {}), /policy takes/u)
})
