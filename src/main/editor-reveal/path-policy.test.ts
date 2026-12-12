import assert from 'node:assert/strict'
import { link, mkdir, mkdtemp, realpath, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, test } from 'vitest'

import { nodePathPolicyFs } from './editor-tool-backends'
import {
  classifyAgentPath,
  displayPathFor,
  isInsideComparable,
  isSensitivePath,
  resolveAgentPath,
  type PathTrust,
} from './path-policy'

// A real directory tree, because the case that matters most — a symlink inside
// the workspace that leads out of it — is only honest against a real
// `realpath`.
let root = ''
let workspace = ''
let outside = ''
let home = ''
let userData = ''

beforeAll(async () => {
  root = await realpath(await mkdtemp(join(tmpdir(), 'editor-reveal-policy-')))
  workspace = join(root, 'workspace')
  outside = join(root, 'elsewhere')
  home = join(root, 'home')
  userData = join(root, 'user-data')
  await mkdir(join(workspace, 'src'), { recursive: true })
  await mkdir(outside, { recursive: true })
  await mkdir(join(home, '.ssh'), { recursive: true })
  await mkdir(userData, { recursive: true })
  await writeFile(join(workspace, 'src', 'a.ts'), 'one\ntwo\nthree\n')
  await writeFile(join(outside, 'notes.txt'), 'outside\n')
  await writeFile(join(outside, 'blob.bin'), Buffer.from([0, 1, 2, 3, 0, 5]))
  await writeFile(join(home, '.ssh', 'id_ed25519'), 'PRIVATE KEY\n')
  await writeFile(join(userData, 'settings.json'), '{}\n')
  // Inside the workspace by name, outside it in fact.
  await symlink(join(home, '.ssh', 'id_ed25519'), join(workspace, 'innocent.txt'))
  await symlink(join(outside, 'notes.txt'), join(workspace, 'notes-link.txt'))
})

afterAll(async () => {
  if (root) await rm(root, { recursive: true, force: true })
})

function trust(overrides: Partial<PathTrust> = {}): PathTrust {
  return {
    trustedRoots: [workspace],
    remote: false,
    homeDir: home,
    userDataDir: userData,
    ...overrides,
  }
}

test('a file inside the workspace opens, with its line count', async () => {
  const verdict = await classifyAgentPath(join(workspace, 'src', 'a.ts'), trust(), nodePathPolicyFs)
  assert.equal(verdict.status, 'opened')
  assert.equal(verdict.status === 'opened' && verdict.lineCount, 3)
  assert.equal(verdict.status === 'opened' && verdict.tier, 'workspace')
})

test('a file outside the workspace opens without asking', async () => {
  const verdict = await classifyAgentPath(join(outside, 'notes.txt'), trust(), nodePathPolicyFs)
  assert.equal(verdict.status, 'opened')
  assert.equal(verdict.status === 'opened' && verdict.tier, 'elsewhere')
})

test('a paired device gets the workspace only: a file outside it is refused', async () => {
  const elsewhere = await classifyAgentPath(join(outside, 'notes.txt'), trust({ remote: true }), nodePathPolicyFs)
  assert.equal(elsewhere.status, 'refused')
  assert.equal(elsewhere.status === 'refused' && elsewhere.reason, 'outside_workspace')
  const inside = await classifyAgentPath(join(workspace, 'src', 'a.ts'), trust({ remote: true }), nodePathPolicyFs)
  assert.equal(inside.status, 'opened')
})

test('a paired device is not shown a file with a second name (a hard link) elsewhere', async () => {
  const secret = join(outside, 'second-name-source.txt')
  await writeFile(secret, 'kept elsewhere\n')
  const named = join(workspace, 'second-name.txt')
  await link(secret, named)
  try {
    const remote = await classifyAgentPath(named, trust({ remote: true }), nodePathPolicyFs)
    assert.equal(remote.status, 'refused')
    assert.equal(remote.status === 'refused' && remote.reason, 'outside_workspace')
    // An agent here runs as the person, who can name the file anyway.
    assert.equal((await classifyAgentPath(named, trust(), nodePathPolicyFs)).status, 'opened')
  } finally {
    await rm(named, { force: true })
    await rm(secret, { force: true })
  }
})

test('a symlink in the workspace that leads to a credential store is refused, not opened', async () => {
  const verdict = await classifyAgentPath(join(workspace, 'innocent.txt'), trust(), nodePathPolicyFs)
  assert.equal(verdict.status, 'refused')
  assert.equal(verdict.status === 'refused' && verdict.reason, 'sensitive_path')
})

test('a symlink in the workspace that leads outside it is judged where it lands', async () => {
  const verdict = await classifyAgentPath(join(workspace, 'notes-link.txt'), trust(), nodePathPolicyFs)
  assert.equal(verdict.status === 'opened' && verdict.tier, 'elsewhere')
  const remote = await classifyAgentPath(join(workspace, 'notes-link.txt'), trust({ remote: true }), nodePathPolicyFs)
  assert.equal(remote.status, 'refused')
})

test('credential stores and the app data folder are refused, even inside a trusted folder', async () => {
  const key = join(home, '.ssh', 'id_ed25519')
  const direct = await classifyAgentPath(key, trust({ trustedRoots: [home] }), nodePathPolicyFs)
  assert.equal(direct.status === 'refused' && direct.reason, 'sensitive_path')
  const appData = await classifyAgentPath(
    join(userData, 'settings.json'),
    trust({ trustedRoots: [root] }),
    nodePathPolicyFs,
  )
  assert.equal(appData.status === 'refused' && appData.reason, 'sensitive_path')
  // Other people's homes, and a Linux home inside a distribution, too.
  assert.equal(isSensitivePath('/Users/dev/.aws/credentials', { homeDir: '/Users/me', userDataDir: '' }), true)
  assert.equal(isSensitivePath('/home/dev/.config/gh/hosts.yml', { homeDir: '', userDataDir: '' }), true)
  assert.equal(isSensitivePath('//wsl.localhost/Ubuntu/home/dev/.netrc', { homeDir: '', userDataDir: '' }), true)
  assert.equal(
    isSensitivePath('/Users/dev/Library/Keychains/login.keychain-db', { homeDir: '', userDataDir: '' }),
    true,
  )
  assert.equal(isSensitivePath('/Users/dev/project/src/ssh.ts', { homeDir: '/Users/dev', userDataDir: '' }), false)
})

test('missing, binary and folder paths are refused with their reason', async () => {
  const missing = await classifyAgentPath(join(workspace, 'nope.ts'), trust(), nodePathPolicyFs)
  assert.equal(missing.status === 'refused' && missing.reason, 'not_found')
  const binary = await classifyAgentPath(
    join(outside, 'blob.bin'),
    trust({ trustedRoots: [outside] }),
    nodePathPolicyFs,
  )
  assert.equal(binary.status === 'refused' && binary.reason, 'binary')
  const folder = await classifyAgentPath(join(workspace, 'src'), trust(), nodePathPolicyFs)
  assert.equal(folder.status === 'refused' && folder.reason, 'not_found')
})

test('relative paths resolve against the agent working directory; ~ against home', () => {
  const resolved = resolveAgentPath('src/a.ts', { cwd: '/Users/dev/repo', wsl: null, homeDir: '/Users/dev' })
  assert.deepEqual(resolved, {
    ok: true,
    value: { path: '/Users/dev/repo/src/a.ts', displayPath: '/Users/dev/repo/src/a.ts' },
  })
  const tilde = resolveAgentPath('~/notes.md', { cwd: null, wsl: null, homeDir: '/Users/dev' })
  assert.equal(tilde.ok && tilde.value.path, '/Users/dev/notes.md')
  const orphan = resolveAgentPath('src/a.ts', { cwd: null, wsl: null, homeDir: '/Users/dev' })
  assert.equal(orphan.ok, false)
})

test('WSL: Linux paths convert to the Windows spelling and keep the Linux one for display', () => {
  const context = {
    cwd: '\\\\wsl.localhost\\Ubuntu\\home\\dev\\repo',
    wsl: { distro: 'Ubuntu' },
    homeDir: 'C:\\Users\\dev',
  }
  const absolute = resolveAgentPath('/home/dev/repo/src/a.ts', context)
  assert.deepEqual(absolute, {
    ok: true,
    value: { path: '\\\\wsl.localhost\\Ubuntu\\home\\dev\\repo\\src\\a.ts', displayPath: '/home/dev/repo/src/a.ts' },
  })
  // Relative is joined in LINUX form onto the Linux spelling of the cwd.
  const relative = resolveAgentPath('../other/b.ts', context)
  assert.deepEqual(relative, {
    ok: true,
    value: { path: '\\\\wsl.localhost\\Ubuntu\\home\\dev\\other\\b.ts', displayPath: '/home/dev/other/b.ts' },
  })
  // A Windows drive seen from Linux.
  const mounted = resolveAgentPath('/mnt/c/work/fix.patch', { ...context, wsl: { distro: null } })
  assert.equal(mounted.ok && mounted.value.path, 'C:\\work\\fix.patch')
  // Without the distribution a distribution path has no Windows spelling.
  assert.equal(resolveAgentPath('/tmp/fix.patch', { ...context, wsl: { distro: null } }).ok, false)
  // And the two spellings of one WSL folder compare as one.
  assert.equal(
    isInsideComparable('\\\\wsl$\\Ubuntu\\home\\dev\\repo', '\\\\wsl.localhost\\ubuntu\\home\\dev\\repo\\src\\a.ts'),
    true,
  )
})

test('display paths are workspace-relative inside it and the agent spelling outside', () => {
  assert.equal(
    displayPathFor({ path: '/Users/dev/repo/src/a.ts', displayPath: '/Users/dev/repo/src/a.ts' }, '/Users/dev/repo'),
    'src/a.ts',
  )
  assert.equal(
    displayPathFor({ path: '/tmp/fix.patch', displayPath: '/tmp/fix.patch' }, '/Users/dev/repo'),
    '/tmp/fix.patch',
  )
})
