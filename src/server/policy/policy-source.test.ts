import assert from 'node:assert/strict'
import { test } from 'vitest'

import {
  ManagedPolicyError,
  parseRegQuery,
  POLICY_LINUX_FILE,
  readMachinePolicy,
  READ_POLICY_KEY_SCRIPT,
  registryToPolicy,
  type PolicySourceDeps,
} from './policy-source'
import { MANAGED_POLICY_SCHEMA } from '../../shared/policy/policy-schema'

type Facts = { isFile: boolean; isSymbolicLink: boolean; uid: number; mode: number }

const rootFile: Facts = { isFile: true, isSymbolicLink: false, uid: 0, mode: 0o100644 }
const rootFolder: Facts = { isFile: false, isSymbolicLink: false, uid: 0, mode: 0o40755 }

function deps(
  overrides: Partial<PolicySourceDeps> & { files?: Record<string, Facts>; texts?: Record<string, string> },
): PolicySourceDeps {
  const files = overrides.files ?? {}
  const texts = overrides.texts ?? {}
  return {
    platform: 'linux',
    inspect: async (path) => files[path] ?? null,
    readText: async (path) => {
      const text = texts[path]
      if (text === undefined) throw new Error('ENOENT')
      return text
    },
    run: async () => ({ code: 1, stdout: '' }),
    userName: () => 'dev',
    ...overrides,
  }
}

const policyText = JSON.stringify({ version: 1, organization: 'Acme', limits: { containers: { enabled: false } } })

test('a Linux machine with no policy file is unmanaged', async () => {
  assert.deepEqual(await readMachinePolicy(deps({})), { state: 'unmanaged' })
})

test('a Linux policy file that root owns is read', async () => {
  const read = await readMachinePolicy(
    deps({
      files: { [POLICY_LINUX_FILE]: rootFile, '/etc/builddog': rootFolder },
      texts: { [POLICY_LINUX_FILE]: policyText },
    }),
  )
  assert.equal(read.state, 'managed')
  assert.ok(read.state === 'managed')
  assert.equal(read.policy.organization, 'Acme')
  assert.equal(read.source.kind, 'linux-file')
  assert.match(read.fingerprint, /^[0-9a-f]{16}$/u)
})

test('a Linux policy that is a link, someone else’s, or writable by others stops the app', async () => {
  const cases: Record<string, Facts>[] = [
    { [POLICY_LINUX_FILE]: { ...rootFile, isSymbolicLink: true, isFile: false }, '/etc/builddog': rootFolder },
    { [POLICY_LINUX_FILE]: { ...rootFile, uid: 1000 }, '/etc/builddog': rootFolder },
    { [POLICY_LINUX_FILE]: { ...rootFile, mode: 0o100666 }, '/etc/builddog': rootFolder },
    { [POLICY_LINUX_FILE]: rootFile, '/etc/builddog': { ...rootFolder, mode: 0o40777 } },
  ]
  for (const files of cases) {
    await assert.rejects(
      readMachinePolicy(deps({ files, texts: { [POLICY_LINUX_FILE]: policyText } })),
      ManagedPolicyError,
    )
  }
})

test('a policy that is not JSON, or not valid, stops the app and says what is wrong', async () => {
  const files = { [POLICY_LINUX_FILE]: rootFile, '/etc/builddog': rootFolder }
  await assert.rejects(readMachinePolicy(deps({ files, texts: { [POLICY_LINUX_FILE]: '{' } })), ManagedPolicyError)
  await assert.rejects(
    readMachinePolicy(
      deps({ files, texts: { [POLICY_LINUX_FILE]: JSON.stringify({ version: 9, organization: 'Acme' }) } }),
    ),
    (error: unknown) => error instanceof ManagedPolicyError && /version 9/u.test(error.message),
  )
})

test('a macOS profile for the device is read through plutil, without the keys that macOS adds', async () => {
  const device = '/Library/Managed Preferences/com.sprintengine.studio.plist'
  const read = await readMachinePolicy(
    deps({
      platform: 'darwin',
      files: { [device]: rootFile },
      run: async (file, args) => {
        assert.equal(file, '/usr/bin/plutil')
        assert.equal(args.at(-1), device)
        return { code: 0, stdout: JSON.stringify({ ...JSON.parse(policyText), PayloadUUID: 'x', PayloadVersion: 1 }) }
      },
    }),
  )
  assert.ok(read.state === 'managed')
  assert.equal(read.source.location, device)
})

test('a macOS profile for the signed-in user is read when the device has none', async () => {
  const user = '/Library/Managed Preferences/dev/com.sprintengine.studio.plist'
  const read = await readMachinePolicy(
    deps({ platform: 'darwin', files: { [user]: rootFile }, run: async () => ({ code: 0, stdout: policyText }) }),
  )
  assert.ok(read.state === 'managed')
  assert.equal(read.source.location, user)
})

test('a Windows machine with no BuildDog key is unmanaged', async () => {
  const read = await readMachinePolicy(
    deps({
      platform: 'win32',
      run: async (_file, args) =>
        args[1] === 'HKLM\\SOFTWARE\\Policies'
          ? { code: 0, stdout: 'HKEY_LOCAL_MACHINE\\SOFTWARE\\Policies\\Microsoft\r\n' }
          : { code: 1, stdout: '' },
    }),
  )
  assert.deepEqual(read, { state: 'unmanaged' })
})

const regOutput = [
  '',
  'HKEY_LOCAL_MACHINE\\SOFTWARE\\Policies\\BuildDog',
  '    version    REG_DWORD    0x1',
  '    organization    REG_SZ    Acme Corp',
  '',
  'HKEY_LOCAL_MACHINE\\SOFTWARE\\Policies\\BuildDog\\limits',
  '',
  'HKEY_LOCAL_MACHINE\\SOFTWARE\\Policies\\BuildDog\\limits\\containers',
  '    enabled    REG_DWORD    0x0',
  '',
  'HKEY_LOCAL_MACHINE\\SOFTWARE\\Policies\\BuildDog\\limits\\agents',
  '    allow    REG_MULTI_SZ    claude-code\\0codex',
  '    maxPermissionMode    REG_SZ    manual',
  '',
  'HKEY_LOCAL_MACHINE\\SOFTWARE\\Policies\\BuildDog\\limits\\agents\\env\\claude-code',
  '    CLAUDE_CODE_USE_BEDROCK    REG_SZ    1',
  '',
  'HKEY_LOCAL_MACHINE\\SOFTWARE\\Policies\\BuildDog\\limits\\extensions\\allow',
  '    2    REG_SZ    acme/*',
  '    1    REG_SZ    sprintengine.canvas',
  '',
].join('\r\n')

test('the registry is read into the policy by the types that the schema gives each key', () => {
  const tree = parseRegQuery(regOutput, 'HKLM\\SOFTWARE\\Policies\\BuildDog')
  assert.deepEqual(registryToPolicy(tree, MANAGED_POLICY_SCHEMA), {
    version: 1,
    organization: 'Acme Corp',
    limits: {
      containers: { enabled: false },
      agents: {
        allow: ['claude-code', 'codex'],
        maxPermissionMode: 'manual',
        env: { 'claude-code': { CLAUDE_CODE_USE_BEDROCK: '1' } },
      },
      extensions: { allow: ['sprintengine.canvas', 'acme/*'] },
    },
  })
})

test('a list whose values are named after their entries is read, as the first ADMX template wrote one', () => {
  const root = 'HKEY_LOCAL_MACHINE\\SOFTWARE\\Policies\\BuildDog\\limits'
  const output = [
    `${root}\\agents\\allow`,
    '    (Default)    REG_SZ    ',
    '    claude-code    REG_SZ    claude-code',
    '    codex    REG_SZ    codex',
    `${root}\\extensions\\allow`,
    '    acme/*    REG_SZ    acme/*',
    '    2    REG_SZ    sprintengine.canvas',
    '    1    REG_SZ    sprintengine.board',
  ].join('\r\n')
  const tree = parseRegQuery(output, 'HKLM\\SOFTWARE\\Policies\\BuildDog')
  assert.deepEqual(registryToPolicy(tree, MANAGED_POLICY_SCHEMA), {
    limits: {
      agents: { allow: ['claude-code', 'codex'] },
      extensions: { allow: ['sprintengine.board', 'sprintengine.canvas', 'acme/*'] },
    },
  })
})

test('a Windows policy in the registry is read and checked', async () => {
  const read = await readMachinePolicy(deps({ platform: 'win32', run: async () => ({ code: 0, stdout: regOutput }) }))
  assert.ok(read.state === 'managed')
  assert.equal(read.policy.limits?.agents?.maxPermissionMode, 'manual')
})

const REG = 'C:\\Windows\\System32\\reg.exe'
const POWERSHELL = 'C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe'
const blocked = 'ERROR: Registry editing has been disabled by your administrator.\r\n'

/** A Windows machine whose reg.exe is blocked, and what PowerShell answers there. */
const withRegBlocked = (regCode: number, powershell: { code: number; stdout: string }) =>
  readMachinePolicy(
    deps({
      platform: 'win32',
      run: async (file) => {
        if (file === REG) return { code: regCode, stdout: blocked }
        assert.equal(file, POWERSHELL)
        return powershell
      },
    }),
  )

test('where reg.exe is blocked, the key is read with PowerShell, whatever reg.exe exits with', async () => {
  const stdout = `${regOutput.trim().replace('Acme Corp', 'Société Générale')}\r\nBUILDDOG-POLICY-OUTPUT-COMPLETE`
  for (const code of [0, 1]) {
    const read = await withRegBlocked(code, { code: 0, stdout })
    assert.ok(read.state === 'managed')
    assert.equal(read.policy.organization, 'Société Générale')
    assert.deepEqual(read.policy.limits?.agents?.allow, ['claude-code', 'codex'])
    assert.equal(read.policy.limits?.containers?.enabled, false)
  }
})

test('where reg.exe is blocked, a machine is unmanaged only when PowerShell says that there is no key', async () => {
  const absent = 'BUILDDOG-POLICY-KEY-ABSENT\r\nBUILDDOG-POLICY-OUTPUT-COMPLETE'
  assert.deepEqual(await withRegBlocked(1, { code: 0, stdout: absent }), { state: 'unmanaged' })
  assert.deepEqual(await withRegBlocked(0, { code: 0, stdout: absent }), { state: 'unmanaged' })
  for (const failed of [
    { code: 1, stdout: '' },
    { code: 0, stdout: '' },
    { code: 1, stdout: absent },
    { code: 0, stdout: 'BUILDDOG-POLICY-KEY-ABSENT' },
    { code: 0, stdout: 'BUILDDOG-POLICY-OUTPUT-COMPLETE' },
    { code: 0, stdout: regOutput },
  ])
    await assert.rejects(withRegBlocked(1, failed), ManagedPolicyError, JSON.stringify(failed))
})

test('a reg.exe that cannot list the policies does not make a machine unmanaged', async () => {
  const read = readMachinePolicy(
    deps({
      platform: 'win32',
      run: async (file, args) =>
        file === REG && args[1] === 'HKLM\\SOFTWARE\\Policies' ? { code: 0, stdout: blocked } : { code: 1, stdout: '' },
    }),
  )
  await assert.rejects(read, ManagedPolicyError)
})

test('PowerShell runs only when reg.exe fails, and its script survives the command line', async () => {
  const asked: string[] = []
  const run = async (file: string) => {
    asked.push(file)
    return { code: 0, stdout: regOutput }
  }
  await readMachinePolicy(deps({ platform: 'win32', run }))
  assert.deepEqual(asked, [REG])
  assert.doesNotMatch(READ_POLICY_KEY_SCRIPT, /"/u)
  assert.match(READ_POLICY_KEY_SCRIPT, /OpenSubKey\('SOFTWARE\\Policies\\BuildDog'\)/u)
  assert.match(READ_POLICY_KEY_SCRIPT, /-join '\\0'/u)
})

test('a development file is honoured only where the caller passes one', async () => {
  const read = await readMachinePolicy(
    deps({ developmentFile: '/tmp/policy.json', texts: { '/tmp/policy.json': policyText } }),
  )
  assert.ok(read.state === 'managed')
  assert.equal(read.source.kind, 'development-file')
})
