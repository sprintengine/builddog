import assert from 'node:assert/strict'
import { execFileSync, spawn, spawnSync } from 'node:child_process'
import {
  chmodSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readlinkSync,
  realpathSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, test } from 'vitest'

import {
  BUILD_READY_MARKER,
  buildImageFromContextScript,
  buildImageScript,
  cloneAddress,
  cloneFolderName,
  clearCacheLines,
  gitHubSignedInScript,
  clearRepoCacheScript,
  cloneScript,
  dockerArchScript,
  dockerCommand,
  dockerStatusScript,
  EXEC_READY_MARKER,
  execSessionScript,
  mirrorFetchArgs,
  mirrorFetchLines,
  prepareChatLoginsLines,
  prepareLoginsScript,
  pullImageScript,
  parseDockerStatus,
  parseRepoCache,
  parseUnpushed,
  removalOutcome,
  removeContainerScript,
  repoCacheScript,
  runContainerArgs,
  runContainerScript,
  unpushedScript,
} from './container-scripts'
import {
  dockerSearchPath,
  holdStdinUntil,
  localHostRunner,
  runOnHost,
  shellQuote,
  sshScriptBody,
  type HostProcess,
} from './docker-host'
import { parseRemoval } from './docker-driver'

const scratch = mkdtempSync(join(tmpdir(), 'se-container-scripts-'))
afterAll(() => rmSync(scratch, { recursive: true, force: true }))

/**
 * The few system tools the scripts use, and nothing else: a host's real
 * `docker` (a CI runner has one in /usr/bin) must never answer for a stand-in.
 */
const BASE = join(scratch, 'base')
mkdirSync(BASE, { recursive: true })
for (const tool of ['sed', 'cat', 'mktemp', 'rm', 'tr', 'printf', 'tail']) {
  const found = ['/usr/bin', '/bin']
    .map((dir) => join(dir, tool))
    .find((path) => {
      try {
        execFileSync('test', ['-x', path])
        return true
      } catch {
        return false
      }
    })
  if (found) symlinkSync(found, join(BASE, tool))
}

/** A directory holding stand-ins for `docker`, `colima` or `git`, each a script answering as told. */
function fakeBin(name: string, tools: Record<string, string>): string {
  const dir = join(scratch, name)
  mkdirSync(dir, { recursive: true })
  for (const [tool, body] of Object.entries(tools)) {
    const path = join(dir, tool)
    writeFileSync(path, `#!/bin/sh\n${body}\n`)
    chmodSync(path, 0o755)
  }
  return dir
}

/** This computer's runner, seeing only the stand-ins in `dir` and the base tools. */
const runnerFor = (dir: string) =>
  localHostRunner({ env: { PATH: `${dir}:${BASE}`, HOME: scratch }, searchPath: false })

const IMAGE = 'builddog-agent:0123456789ab'
const NAME = 'builddog-0123456789abcdef'

async function statusWith(dir: string) {
  const result = await runOnHost(runnerFor(dir), dockerStatusScript(IMAGE), { timeoutMs: 10_000 })
  return parseDockerStatus(result.stdout, 'this Mac')
}

test('a word survives the shell, whatever it holds', () => {
  for (const word of ["it's", 'a b', '$(touch x)', '`id`', '"q"', 'back\\slash', '', 'line\nbreak'])
    assert.equal(execFileSync('/bin/sh', ['-c', `printf %s ${shellQuote(word)}`], { encoding: 'utf8' }), word)
  assert.throws(() => shellQuote('nul\0'))
})

test("an SSH machine's `sh -s` gets the whole script before it runs, and the payload only after the marker", async () => {
  // A script read from stdin, as `ssh … sh -s` gives it: one compound command.
  assert.equal(
    execFileSync('/bin/sh', ['-s'], { input: sshScriptBody('a=1\necho "$a" two'), encoding: 'utf8' }).trim(),
    '1 two',
  )
  // The payload written at once is held until the script says it has become the command reading it.
  const child = spawn('/bin/sh', ['-s'], { stdio: ['pipe', 'pipe', 'pipe'] }) as unknown as HostProcess
  child.stdin.write(sshScriptBody(`echo ${EXEC_READY_MARKER}\nexec cat`))
  const held = holdStdinUntil(child, EXEC_READY_MARKER)
  held.stdin.end('the relay starts here\n')
  let out = ''
  child.stdout.on('data', (chunk: Buffer) => (out += chunk.toString('utf8')))
  await new Promise((resolve) => child.once('close', resolve))
  assert.equal(out, `${EXEC_READY_MARKER}\nthe relay starts here\n`)
})

test('Docker on a host, in words: running, Colima stopped, not running, missing', async () => {
  const ready = await statusWith(
    fakeBin('ready', {
      docker: [
        'case "$1" in',
        '  version) echo 29.2.1 ;;',
        '  context) echo colima ;;',
        '  image) exit 0 ;;',
        'esac',
      ].join('\n'),
    }),
  )
  assert.deepEqual(ready, {
    state: 'ready',
    words: 'Docker 29.2.1 is running on this Mac (Colima).',
    imageReady: true,
    canStart: null,
    context: 'colima',
    version: '29.2.1',
  })
  const stopped = await statusWith(fakeBin('stopped', { docker: 'exit 1', colima: 'exit 1' }))
  assert.deepEqual(stopped, {
    state: 'stopped',
    words: 'Colima is installed on this Mac, but it is stopped.',
    imageReady: false,
    canStart: 'colima',
  })
  const down = await statusWith(fakeBin('down', { docker: 'exit 1' }))
  assert.equal(down.state, 'not-running')
  assert.equal(down.words, 'Docker is installed on this Mac, but it is not running.')
  const missing = await statusWith(fakeBin('missing', {}))
  assert.equal(missing.state, 'missing')
  assert.equal(missing.words, "Couldn't find Docker on this Mac.")
  const noImage = await statusWith(
    fakeBin('no-image', {
      docker: 'case "$1" in version) echo 28.0.0 ;; context) echo default ;; image) exit 1 ;; esac',
    }),
  )
  assert.equal(noImage.imageReady, false)
  assert.equal(noImage.words, 'Docker 28.0.0 is running on this Mac.')
  assert.equal(noImage.context, 'default')
  // A login profile's greeting before the answer is not the answer.
  assert.equal(parseDockerStatus('Welcome to build-box\n@@docker missing\n', 'build-box').state, 'missing')
  assert.equal(parseDockerStatus('', 'build-box').state, 'unreachable')
  // What a place can be offered: its system, and whether Homebrew is there.
  const mac = parseDockerStatus('@@os Darwin\n@@brew yes\n@@docker missing\n', 'this Mac')
  assert.equal(mac.os, 'Darwin')
  assert.equal(mac.homebrew, true)
  const linux = parseDockerStatus('@@os Linux\n@@docker missing\n', 'build-box')
  assert.equal(linux.os, 'Linux')
  assert.equal(linux.homebrew, undefined)
  const withBrew = await statusWith(fakeBin('with-brew', { brew: 'exit 0', uname: 'echo Darwin' }))
  assert.equal(withBrew.state, 'missing')
  assert.equal(withBrew.os, 'Darwin')
  assert.equal(withBrew.homebrew, true)
})

test('only names Studio minted are spelled bare in a script', () => {
  assert.throws(() => execSessionScript('builddog-x; rm -rf /'))
  assert.throws(() => removeContainerScript('postgres'))
  assert.throws(() => runContainerScript({ name: NAME, image: 'x; id', machineId: '0123456789abcdef' }))
  assert.throws(() => dockerCommand('colima; id'))
  assert.throws(() => cloneScript({ name: NAME, address: 'x', folder: '../etc' }))
  assert.throws(() => unpushedScript('builddog-x; id'))
  // A repository's address is a quoted word, whatever it holds.
  const script = cloneScript({ name: NAME, address: "https://example.com/it's $(here).git", folder: 'x' })
  assert.ok(script.includes(`'https://example.com/it'\\''s $(here).git'`))
})

test('a container is made without capabilities, with its home and the host logins as volumes, on the context it was asked under', () => {
  const run = runContainerScript({ name: NAME, image: IMAGE, machineId: '0123456789abcdef', context: 'colima' })
  assert.match(
    run,
    /^docker --context colima volume create --label builddog\.container=1 --label builddog\.machine=0123456789abcdef builddog-0123456789abcdef-home /u,
  )
  assert.match(run, /\ndocker --context colima run -d /u)
  assert.match(run, / --cap-drop ALL --security-opt no-new-privileges /u)
  assert.match(run, /--label builddog\.container=1 /u)
  // Its own home, the host's logins, and the host's repository cache and agent cache, read-only:
  // Studio's volumes. Nothing of the host's folders is mounted.
  assert.deepEqual(run.match(/-v \S+/gu), [
    '-v builddog-0123456789abcdef-home:/home/node',
    '-v builddog-logins:/studio-logins',
    '-v builddog-repos:/studio-repos:ro',
    '-v builddog-agents:/studio-agents:ro',
  ])
  assert.match(run, /docker --context colima volume create --label builddog\.agents=1 builddog-agents /u)
  assert.throws(() =>
    runContainerScript({ name: NAME, image: IMAGE, machineId: '0123456789abcdef', agentsVolume: 'other; id' }),
  )
  assert.match(run, /docker --context colima volume create --label builddog\.repos=1 builddog-repos /u)
  assert.throws(() =>
    runContainerScript({ name: NAME, image: IMAGE, machineId: '0123456789abcdef', reposVolume: 'other; id' }),
  )
  assert.match(run, /docker --context colima volume create --label builddog\.logins=1 builddog-logins /u)
  // Each CLI is pointed into the logins by name.
  for (const variable of [
    'CLAUDE_CONFIG_DIR=/studio-logins/claude',
    'CODEX_HOME=/studio-logins/codex',
    'GROK_HOME=/studio-logins/grok',
    'XDG_CONFIG_HOME=/studio-logins/config',
    'XDG_DATA_HOME=/studio-logins/data',
  ])
    assert.ok(run.includes(` -e ${variable} `), variable)
  assert.doesNotMatch(run, /--mount|--privileged|--cap-add|-v \//u)
  // The host's default context is not named, so DOCKER_HOST still decides it.
  assert.equal(dockerCommand(null), 'docker')
  assert.equal(dockerCommand('default'), 'docker')
  for (const script of [
    execSessionScript(NAME, { context: 'colima' }),
    removeContainerScript(NAME, 'colima'),
    cloneScript({ name: NAME, address: 'https://github.com/acme/app.git', folder: 'app', context: 'colima' }),
    unpushedScript(NAME, 'colima'),
  ])
    assert.doesNotMatch(script.replace(/docker --context colima /gu, ''), /\bdocker /u, script)
})

test('the image is built from the Dockerfile carried in the script, so a host is sent nothing else', async () => {
  const dir = fakeBin('build', { docker: 'cat > "$HOME/received-dockerfile"; echo "args: $*"' })
  const dockerfile = 'FROM node:22\nRUN echo "it\'s $HOME"\n'
  const result = await runOnHost(runnerFor(dir), buildImageScript(IMAGE, dockerfile))
  assert.match(result.stdout, /args: build -q -t builddog-agent:0123456789ab --label builddog\.image=agent -/u)
  assert.equal(execFileSync('cat', [join(scratch, 'received-dockerfile')], { encoding: 'utf8' }), dockerfile)
  assert.throws(() => buildImageScript(IMAGE, 'FROM x\nBUILDDOG_DOCKERFILE_END_7f3a\n'))
})

test('an image that carries the server is built from a context sent after the script says it is ready', async () => {
  const dir = fakeBin('build-context', {
    docker: 'case "$1" in version) echo arm64 ;; *) cat > "$HOME/received-context"; echo "args: $*" ;; esac',
  })
  const script = buildImageFromContextScript(IMAGE, 'colima')
  assert.equal(script.split('\n')[0], `echo ${BUILD_READY_MARKER}`)
  const fakeDocker = script.replace('docker --context colima', 'docker')
  const result = await runOnHost(runnerFor(dir), fakeDocker, { input: 'the context' })
  assert.match(result.stdout, /args: build -q -t builddog-agent:0123456789ab --label builddog\.image=agent -/u)
  assert.equal(readFileSync(join(scratch, 'received-context'), 'utf8'), 'the context')
  const arch = await runOnHost(runnerFor(dir), dockerArchScript())
  assert.equal(arch.stdout.trim(), '@@arch arm64')
  assert.throws(() => buildImageFromContextScript('x; id'))
})

test("a published image is kept under the build's own tag only when its recipe label is this build's, and a pull never fails the script", async () => {
  const published = '127.0.0.1:5000/builddog-container:0123456789ab'
  const recipe = 'ab'.repeat(32)
  // A Docker whose pull answers as told, and which says what was tagged and removed.
  const dockerWith = (name: string, pull: string, label: string) =>
    fakeBin(name, {
      docker: [
        'case "$1" in',
        `  pull) ${pull} ;;`,
        `  image) if [ "$2" = inspect ]; then echo '${label}'; else echo "removed $3" >> "$0.did"; fi ;;`,
        '  tag) echo "tagged $2 as $3" >> "$0.did" ;;',
        'esac',
      ].join('\n'),
    })
  const pull = (dir: string) =>
    runOnHost(runnerFor(dir), pullImageScript({ published, image: IMAGE, recipe }), { timeoutMs: 10_000 })
  const did = (dir: string) =>
    existsSync(join(dir, 'docker.did')) ? readFileSync(join(dir, 'docker.did'), 'utf8') : ''

  const okDocker = dockerWith('pull-ok', `echo ${published}`, recipe)
  const ok = await pull(okDocker)
  assert.equal(ok.code, 0)
  assert.equal(ok.stdout.trim(), '@@pull ok')
  assert.equal(did(okDocker), `tagged ${published} as ${IMAGE}\nremoved ${published}\n`)

  const refused = await pull(dockerWith('pull-refused', 'echo "Error response from daemon: denied" >&2; exit 1', ''))
  assert.equal(refused.code, 0)
  assert.equal(refused.stdout.trim(), '@@pull failed')
  assert.match(refused.stderr, /denied/u)

  // Pushed under this tag, but built from another recipe: removed, and never tagged as this build's.
  const otherDocker = dockerWith('pull-other', `echo ${published}`, 'cd'.repeat(32))
  const other = await pull(otherDocker)
  assert.equal(other.stdout.trim(), '@@pull mismatch')
  assert.equal(did(otherDocker), `removed ${published}\n`)

  assert.throws(() => pullImageScript({ published: 'ghcr.io/acme/x:tag; id', image: IMAGE, recipe }))
  assert.throws(() => pullImageScript({ published, image: IMAGE, recipe: 'not a digest' }))
})

test("a container is removed only when it carries Studio's label, and called gone only when Docker says so", async () => {
  const docker = (inspect: string, version = 'echo 29') =>
    fakeBin(`rm-${Math.random().toString(36).slice(2)}`, {
      docker: [
        'case "$1" in',
        `  version) ${version} ;;`,
        `  inspect) ${inspect} ;;`,
        '  rm) echo "removed $3" >&2 ;;',
        `  volume) case "$2" in inspect) ${inspect} ;; rm) echo "volume removed $3" >&2 ;; esac ;;`,
        'esac',
      ].join('\n'),
    })
  const remove = async (dir: string) => {
    const result = await runOnHost(runnerFor(dir), removeContainerScript(NAME))
    return {
      said: /@@removed (\S+)/u.exec(result.stdout)?.[1],
      outcome: removalOutcome(parseRemoval(result), NAME, 'this Mac'),
      result,
    }
  }
  const absent = await remove(docker(`echo "Error: No such object: ${NAME}" >&2; exit 1`))
  assert.equal(absent.said, 'absent')
  assert.deepEqual(absent.outcome, { ok: true })
  // Docker 29 says it in lower case.
  const absentOn29 = await remove(docker(`echo "error: no such object: ${NAME}" >&2; exit 1`))
  assert.equal(absentOn29.said, 'absent')
  const ours = await remove(docker('echo 1'))
  assert.equal(ours.said, 'yes')
  // Its home volume goes with it, by its own name.
  assert.match(ours.result.stderr, /volume removed builddog-0123456789abcdef-home/u)
  const theirs = await remove(docker('echo ""'))
  assert.equal(theirs.said, 'not-ours')
  assert.doesNotMatch(theirs.result.stderr, /removed/u)
  // Docker not running: the container is not called gone, and the words say it stays.
  const stopped = await remove(docker('echo 1', 'exit 1'))
  assert.equal(stopped.said, 'no-docker')
  assert.equal(stopped.outcome.ok, false)
  assert.match(
    stopped.outcome.ok ? '' : stopped.outcome.message,
    /Docker isn't running on this Mac, so .* is still there/u,
  )
  // Any other answer from inspect is a failure, not an absence.
  const odd = await remove(docker('echo "permission denied while trying to connect" >&2; exit 1'))
  assert.equal(odd.said, 'failed')
  assert.match(odd.outcome.ok ? '' : odd.outcome.message, /permission denied/u)
})

test('a repository to clone, as a person types it, and the folder it lands in', () => {
  assert.equal(cloneAddress('acme/app'), 'https://github.com/acme/app.git')
  assert.equal(cloneAddress(' acme/app.git '), 'https://github.com/acme/app.git')
  assert.equal(cloneAddress('https://github.com/acme/app'), 'https://github.com/acme/app')
  assert.equal(cloneAddress('git@github.com:acme/app.git'), 'git@github.com:acme/app.git')
  assert.equal(cloneAddress('ssh://git@example.com/acme/app.git'), 'ssh://git@example.com/acme/app.git')
  for (const bad of ['', 'app', '--upload-pack=id', 'file:///etc', 'https://x y/z', '/Users/dev/app'])
    assert.equal(cloneAddress(bad), null, bad)
  assert.equal(cloneFolderName('https://github.com/acme/demo-app.git'), 'demo-app')
  assert.equal(cloneFolderName('git@github.com:acme/app.git'), 'app')
  assert.equal(cloneFolderName('https://example.com/a/..'), 'repo')
})

test('a clone runs inside as the agent, with no password prompt, and never over a folder already there', async () => {
  const dir = fakeBin('clone', {
    docker: ['case "$1" in', '  start) exit 0 ;;', '  exec) echo "args: $*" ;;', 'esac'].join('\n'),
  })
  const result = await runOnHost(
    runnerFor(dir),
    cloneScript({ name: NAME, address: 'https://github.com/acme/app.git', folder: 'app' }),
  )
  assert.match(
    result.stdout,
    /args: exec -u node -e HOME=\/home\/node -w \/home\/node builddog-0123456789abcdef sh -c /u,
  )
  assert.match(result.stdout, /GIT_TERMINAL_PROMPT=0 git clone -q -- "\$1" \/home\/node\/work\/app/u)
  assert.match(result.stdout, /if \[ -e \/home\/node\/work\/app \]; then echo "@@clone exists/u)
  // The address, and an empty mirror: without a cache the container clones directly.
  assert.match(result.stdout, / sh https:\/\/github\.com\/acme\/app\.git $/mu)
})

test('what deleting a container would lose: unpushed branches, uncommitted changes, detached commits and stashes', async () => {
  const work = realpathSync(mkdtempSync(join(scratch, 'unpushed-')))
  const git = (cwd: string, ...args: string[]) =>
    execFileSync('git', ['-c', 'user.name=Dev', '-c', 'user.email=dev@example.com', ...args], {
      cwd,
      encoding: 'utf8',
    })
  const origin = join(work, 'origin.git')
  execFileSync('git', ['init', '-q', '--bare', origin])
  const repo = join(work, 'home', 'work', 'app')
  mkdirSync(repo, { recursive: true })
  git(repo, 'init', '-q', '-b', 'main')
  git(repo, 'commit', '-q', '--allow-empty', '-m', 'one')
  git(repo, 'remote', 'add', 'origin', origin)
  git(repo, 'push', '-q', 'origin', 'main')
  // A branch with no upstream and two commits of its own.
  git(repo, 'checkout', '-q', '-b', 'agent/fix')
  git(repo, 'commit', '-q', '--allow-empty', '-m', 'two')
  git(repo, 'commit', '-q', '--allow-empty', '-m', 'three')
  git(repo, 'checkout', '-q', 'main')
  // A stash.
  writeFileSync(join(repo, 'stashed.txt'), 'x\n')
  git(repo, 'stash', 'push', '-q', '-u')
  // A worktree with an untracked file and an uncommitted change.
  const dirty = join(work, 'home', 'work', '.builddog-worktrees', 'app', 'dirty')
  git(repo, 'worktree', 'add', '-q', '-b', 'agent/dirty', dirty, 'main')
  writeFileSync(join(dirty, 'new.txt'), 'x\n')
  // A detached worktree with a commit on no branch.
  const detached = join(work, 'home', 'work', '.builddog-worktrees', 'app', 'detached')
  git(repo, 'worktree', 'add', '-q', '--detach', detached, 'main')
  git(detached, 'commit', '-q', '--allow-empty', '-m', 'adrift')
  // A stand-in docker that runs the inside script here, with this scratch home as the container's.
  const inside = join(work, 'home')
  const dir = fakeBin('unpushed', {
    docker: [
      'case "$1" in',
      '  start) exit 0 ;;',
      `  exec) shift 6; script="$3"; script="$(printf '%s' "$script" | sed 's#/home/node#${inside}#g')"; exec /bin/sh -c "$script" ;;`,
      'esac',
    ].join('\n'),
  })
  const result = await runOnHost(
    localHostRunner({ env: { PATH: `${dir}:${BASE}:/usr/bin:/bin`, HOME: scratch }, searchPath: false }),
    unpushedScript(NAME),
  )
  assert.deepEqual(parseUnpushed(result.stdout), {
    branches: [{ repo, branch: 'agent/fix', commits: 2 }],
    dirty: [{ worktree: dirty, files: 1 }],
    detached: [{ worktree: detached, commits: 1 }],
    stashes: [{ repo, count: 1 }],
  })
  assert.equal(parseUnpushed('@@branch 1\t/x\tb\n'), null, 'an answer that did not finish is not "nothing"')
})

test("Docker's usual homes join the PATH an app opened from the Dock has", () => {
  const path = dockerSearchPath('/usr/bin:/bin', {
    platform: 'darwin',
    home: '/Users/dev',
    loginPath: '/opt/homebrew/bin:/usr/bin',
  })
  assert.deepEqual(path.split(':'), [
    '/opt/homebrew/bin',
    '/usr/bin',
    '/bin',
    '/usr/local/bin',
    '/Users/dev/.docker/bin',
    '/Applications/Docker.app/Contents/Resources/bin',
  ])
})

test("a container's session is a shell inside it, as the agent's user, once Docker has started it", async () => {
  const dir = fakeBin('exec', {
    docker: ['case "$1" in', '  start) echo started >&2 ;;', '  exec) echo "args: $*" ;;', 'esac'].join('\n'),
  })
  const result = await runOnHost(runnerFor(dir), execSessionScript(NAME))
  assert.match(result.stderr, /started/u)
  assert.match(
    result.stdout,
    /args: exec -i -u node -w \/home\/node -e HOME=\/home\/node builddog-0123456789abcdef sh -s/u,
  )
})

test('a container that did not start is never said to run', async () => {
  const docker = fakeBin('run-fails', { docker: ['case "$1" in', '  run) exit 125 ;;', 'esac'].join('\n') })
  const made = await runOnHost(
    runnerFor(docker),
    runContainerScript({ name: NAME, image: IMAGE, machineId: '0123456789abcdef' }),
  )
  assert.notEqual(made.code, 0)
})

test('the logins volume is readied once a container is made: every folder, first files only where none is, the home linked', () => {
  const script = prepareLoginsScript(NAME)
  assert.match(script, /^docker exec -u node -e HOME=\/home\/node builddog-0123456789abcdef sh -c /u)
  // Run for real against a scratch folder standing in for the volume and the home.
  const root = mkdtempSync(join(scratch, 'logins-'))
  const home = join(root, 'home')
  mkdirSync(join(home, '.kimi-code'), { recursive: true })
  writeFileSync(join(home, '.kimi-code', 'device_id'), 'made before the link\n')
  const inside = /sh -c ('(?:[^']|'\\'')*')$/u.exec(script)![1]!.slice(1, -1).replace(/'\\''/gu, "'")
  const logins = join(root, 'logins')
  const run = () =>
    execFileSync('/bin/sh', ['-c', inside.replaceAll('/studio-logins', logins)], {
      env: { PATH: '/usr/bin:/bin', HOME: home },
      encoding: 'utf8',
    })
  run()
  for (const folder of ['claude', 'codex', 'grok', 'config/git', 'data', 'kimi-code'])
    assert.ok(statSync(join(logins, folder)).isDirectory(), folder)
  assert.match(readFileSync(join(logins, 'claude', '.claude.json'), 'utf8'), /hasCompletedOnboarding/u)
  assert.match(
    readFileSync(join(logins, 'config', 'git', 'config'), 'utf8'),
    /\thelper = !\/usr\/local\/bin\/gh auth git-credential/u,
  )
  assert.equal(readlinkSync(join(home, '.kimi-code')), join(logins, 'kimi-code'))
  assert.equal(readFileSync(join(logins, 'kimi-code', 'device_id'), 'utf8'), 'made before the link\n')
  // A file a CLI wrote is never overwritten on the next start.
  writeFileSync(join(logins, 'claude', '.claude.json'), '{"signedIn":true}\n')
  run()
  assert.equal(readFileSync(join(logins, 'claude', '.claude.json'), 'utf8'), '{"signedIn":true}\n')
})

test("a chat's container shares only the login files: a volume of its own, and no CLI's folder pointed into it", () => {
  const { volumes, run } = runContainerArgs({
    name: NAME,
    image: IMAGE,
    machineId: '0123456789abcdef',
    loginFiles: true,
  })
  assert.ok(volumes.some((each) => each.at(-1) === 'builddog-logins-shared'))
  assert.ok(run.includes('builddog-logins-shared:/studio-logins'))
  assert.equal(
    run.some((each) => each.startsWith('builddog-logins:')),
    false,
  )
  const env = run.filter((_, index) => run[index - 1] === '-e')
  assert.deepEqual(env, [
    'BUILDDOG_CONTAINER=1',
    'CLAUDE_CONFIG_DIR=/home/node/.claude',
    'CLAUDE_SECURESTORAGE_CONFIG_DIR=/studio-logins/claude',
    'GROK_AUTH_PATH=/studio-logins/grok/auth.json',
  ])
})

test("a chat container's home is readied with its own first files and a link for each login, and readied again without a change", () => {
  const root = mkdtempSync(join(scratch, 'chat-logins-'))
  const logins = join(root, 'logins')
  const bin = join(root, 'bin')
  mkdirSync(bin, { recursive: true })
  // A stand-in for Kimi's login that writes its models, as the real one does when a login is there.
  writeFileSync(
    join(bin, 'kimi'),
    '#!/bin/sh\necho "$*" >> "$HOME/kimi-ran"\necho models > "$HOME/.kimi-code/config.toml"\n',
  )
  writeFileSync(join(bin, 'timeout'), '#!/bin/sh\nshift\nexec "$@"\n')
  for (const each of ['kimi', 'timeout']) chmodSync(join(bin, each), 0o755)
  const ready = (home: string, cli?: string) => {
    mkdirSync(home, { recursive: true })
    execFileSync('/bin/sh', ['-c', prepareChatLoginsLines(cli).replaceAll('/studio-logins', logins)], {
      env: { PATH: `${bin}:/usr/bin:/bin`, HOME: home },
    })
  }
  const one = join(root, 'one')
  const two = join(root, 'two')
  ready(one, 'kimi-code')
  assert.equal(existsSync(join(one, 'kimi-ran')), false, 'no login is there yet, so Kimi is not asked')
  assert.match(readFileSync(join(one, '.claude', '.claude.json'), 'utf8'), /hasCompletedOnboarding/u)
  assert.match(readFileSync(join(one, '.config', 'git', 'config'), 'utf8'), /gh auth git-credential/u)
  // What one container signs in with is there in the other, and what it keeps beside it is not.
  for (const file of [
    '.codex/auth.json',
    '.config/gh/hosts.yml',
    '.config/cursor/auth.json',
    '.kimi-code/credentials/k',
  ])
    writeFileSync(join(one, file), file)
  writeFileSync(join(one, '.codex', 'config.toml'), 'private')
  writeFileSync(join(one, '.claude', '.claude.json'), '{"mine":true}')
  ready(two, 'kimi-code')
  for (const file of [
    '.codex/auth.json',
    '.config/gh/hosts.yml',
    '.config/cursor/auth.json',
    '.kimi-code/credentials/k',
  ])
    assert.equal(readFileSync(join(two, file), 'utf8'), file)
  assert.equal(existsSync(join(two, '.codex', 'config.toml')), false)
  assert.equal(readFileSync(join(two, 'kimi-ran'), 'utf8'), 'login\n')
  assert.ok(existsSync(join(two, '.kimi-code', 'config.toml')))
  ready(one)
  assert.equal(readFileSync(join(one, '.claude', '.claude.json'), 'utf8'), '{"mine":true}')
})

const CACHE = { image: IMAGE, mirror: 'app-0123456789abcdef.git' }

test("a clone through the host's cache: a helper fetches into the mirror, and the container copies from it, read-only", () => {
  const script = cloneScript({
    name: NAME,
    address: "https://example.com/it's $(here).git",
    folder: 'app',
    context: 'colima',
    cache: CACHE,
  })
  const helper = script.split('\n').find((line) => line.includes(' run --rm '))!
  // The helper: Studio's label, no capabilities, the agent's user, the cache writable and the sign-ins read-only.
  assert.match(helper, /docker --context colima volume create --label builddog\.repos=1 builddog-repos /u)
  assert.match(helper, / --label builddog\.container=1 --cap-drop ALL --security-opt no-new-privileges -u node /u)
  assert.deepEqual(helper.match(/-v \S+/gu), [
    '-v builddog-logins:/studio-logins:ro',
    '-v builddog-repos:/studio-repos',
  ])
  assert.ok(helper.includes(` ${IMAGE} sh -c `))
  // A container that shares only the login files: the helper reads GitHub's from their volume.
  const shared = mirrorFetchArgs({ ...CACHE, loginFiles: true }).helper
  assert.ok(shared.includes('builddog-logins-shared:/studio-logins:ro'))
  assert.equal(shared.filter((each) => each === '-e').length, 1, 'only the home: no folder is pointed into the volume')
  assert.match(
    mirrorFetchLines(CACHE.mirror),
    /ln -s \/studio-logins\/gh\/hosts\.yml "\$HOME\/\.config\/gh\/hosts\.yml"/u,
  )
  // The address is one quoted word wherever it goes.
  assert.equal(script.split(`'https://example.com/it'\\''s $(here).git'`).length - 1, 2)
  // Nothing a container could have written to the shared sign-ins steers the helper's git.
  const fetch = mirrorFetchLines(CACHE.mirror)
  assert.match(fetch, /GIT_CONFIG_GLOBAL=\/dev\/null GIT_CONFIG_NOSYSTEM=1/u)
  assert.match(fetch, /fetch -q --prune --no-write-fetch-head "\$1" '\+refs\/heads\/\*:refs\/heads\/\*'/u)
  assert.match(fetch, /flock -w 600 9/u)
  // The container's own step: a copy of the mirror, with its remote set to the repository itself.
  assert.ok(script.includes('git clone -q --no-hardlinks -- "$2" /home/node/work/app'))
  assert.ok(script.includes('git -C /home/node/work/app remote set-url origin "$1"'))
  assert.ok(script.includes('mirror=/studio-repos/app-0123456789abcdef.git'))
  // Names spelled bare are checked.
  assert.throws(() => cloneScript({ name: NAME, address: 'x', folder: 'app', cache: { ...CACHE, mirror: '../x.git' } }))
  assert.throws(() => cloneScript({ name: NAME, address: 'x', folder: 'app', cache: { ...CACHE, image: 'x; id' } }))
  assert.throws(() => cloneScript({ name: NAME, address: 'x', folder: 'app', cache: { ...CACHE, volume: 'v; id' } }))
})

/** A stand-in `docker` whose helper run answers as told; `exec` runs the container's own step here, in `$HOME`. */
function cacheDocker(name: string, helper: string): string {
  return fakeBin(name, {
    docker: [
      'case "$1" in',
      '  start|volume) exit 0 ;;',
      `  run) ${helper} ;;`,
      // `exec -u node -e HOME=… -w … <name> test -e <path>` or `… <name> sh -c <script> sh <address> <mirror>`.
      '  exec) shift 8; case "$1" in test) exit 1 ;; sh) shift 3; printf "%s\n" "$@" > "$HOME/exec-args" ;; esac ;;',
      'esac',
    ].join('\n'),
  })
}

test('a clone whose cache step fails says so and clones directly; one whose cache worked is given the mirror', async () => {
  const failed = await runOnHost(
    runnerFor(cacheDocker('cache-failed', 'echo "fatal: could not read Username" >&2; exit 3')),
    cloneScript({ name: NAME, address: 'https://github.com/acme/app.git', folder: 'app', cache: CACHE }),
  )
  assert.match(failed.stdout, /^@@cache failed fatal: could not read Username$/mu)
  // The container's step is given no mirror, so it clones the repository directly.
  assert.equal(readFileSync(join(scratch, 'exec-args'), 'utf8'), 'sh\nhttps://github.com/acme/app.git\n\n')
  const worked = await runOnHost(
    runnerFor(cacheDocker('cache-worked', 'exit 0')),
    cloneScript({ name: NAME, address: 'https://github.com/acme/app.git', folder: 'app', cache: CACHE }),
  )
  assert.doesNotMatch(worked.stdout, /@@cache failed/u)
  assert.equal(
    readFileSync(join(scratch, 'exec-args'), 'utf8'),
    'sh\nhttps://github.com/acme/app.git\n/studio-repos/app-0123456789abcdef.git\n',
  )
})

test("the container's step: a copy of the mirror that keeps working without it, its remote the repository itself", () => {
  // The container's own lines, run here against a real mirror in place of the cache.
  const script = cloneScript({ name: NAME, address: 'https://github.com/acme/app.git', folder: 'app', cache: CACHE })
  const quoted = [...script.matchAll(/sh -c ('(?:[^']|'\\'')*') sh /gu)].at(-1)![1]!
  const inside = execFileSync('/bin/sh', ['-c', `printf %s ${quoted}`], { encoding: 'utf8' })
  const home = join(scratch, 'clone-home')
  mkdirSync(home, { recursive: true })
  const git = (args: string[], cwd = home) =>
    execFileSync('git', args, { cwd, encoding: 'utf8', env: { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null' } }).trim()
  git(['init', '-q', '-b', 'main', 'source'])
  git(
    ['-c', 'user.name=Dev', '-c', 'user.email=dev@example.com', 'commit', '-q', '--allow-empty', '-m', 'first'],
    join(home, 'source'),
  )
  git(['clone', '-q', '--mirror', 'source', 'mirror.git'])
  const local = inside.replaceAll('/home/node/work', join(home, 'work'))
  const out = execFileSync(
    '/bin/sh',
    ['-c', local, 'sh', 'https://github.com/acme/app.git', join(home, 'mirror.git')],
    {
      encoding: 'utf8',
      env: { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null' },
    },
  )
  assert.match(out, /^@@cache used$/mu)
  const clone = join(home, 'work', 'app')
  assert.equal(git(['remote', 'get-url', 'origin'], clone), 'https://github.com/acme/app.git')
  rmSync(join(home, 'mirror.git'), { recursive: true, force: true })
  git(['fsck', '--no-progress', '--no-dangling'], clone)
  assert.equal(git(['log', '-1', '--format=%s'], clone), 'first')
})

test("the helper's fetch gives up on a stalled transfer, and within a deadline that leaves the direct clone time", () => {
  const fetch = mirrorFetchLines(CACHE.mirror)
  assert.match(fetch, /^timeout 300 git -c http\.lowSpeedLimit=1000 -c http\.lowSpeedTime=60 .* fetch -q /mu)
  // ls-remote goes through `g`, which has the same stall limit.
  assert.match(fetch, /^g\(\) \{ git -c http\.lowSpeedLimit=1000 -c http\.lowSpeedTime=60 /mu)
  assert.match(fetch, /\$\(g ls-remote --symref /u)
})

test('a new mirror whose repository names no default branch fails, and is removed, so the clone goes direct', () => {
  const home = join(scratch, 'mirror-head')
  const bin = fakeBin('mirror-head-bin', { flock: 'exit 0', timeout: 'shift; exec "$@"' })
  mkdirSync(home, { recursive: true })
  const git = (args: string[], cwd = home) =>
    execFileSync('git', args, { cwd, encoding: 'utf8', env: { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null' } }).trim()
  git(['init', '-q', '-b', 'main', 'source'])
  git(
    ['-c', 'user.name=Dev', '-c', 'user.email=dev@example.com', 'commit', '-q', '--allow-empty', '-m', 'first'],
    join(home, 'source'),
  )
  const fetchInto = (mirror: string) => {
    const script = mirrorFetchLines(mirror).replaceAll('/studio-repos', home)
    return spawnSync('/bin/sh', ['-c', script, 'sh', join(home, 'source')], {
      encoding: 'utf8',
      env: { ...process.env, PATH: `${bin}:${process.env.PATH}` },
    })
  }
  // A detached HEAD: ls-remote names no branch for it.
  git(['checkout', '-q', '--detach'], join(home, 'source'))
  const headless = fetchInto('headless-0123456789abcdef.git')
  assert.equal(headless.status, 3)
  assert.match(headless.stderr, /the repository named no default branch/u)
  assert.equal(existsSync(join(home, 'headless-0123456789abcdef.git')), false, 'the empty mirror is not kept')
  // With a default branch, the mirror is kept and its HEAD names it.
  git(['checkout', '-q', 'main'], join(home, 'source'))
  const named = fetchInto('named-0123456789abcdef.git')
  assert.equal(named.status, 0, named.stderr)
  assert.equal(git(['symbolic-ref', 'HEAD'], join(home, 'named-0123456789abcdef.git')), 'refs/heads/main')
})

test('every use of the repository cache holds its lock shared, and Clear takes it alone', () => {
  // The helper's fetch: the whole cache shared, before its own mirror's lock.
  const fetch = mirrorFetchLines(CACHE.mirror)
  const shared = fetch.indexOf('exec 8>/studio-repos/.cache.lock && flock -s -w 600 8')
  assert.ok(shared >= 0, 'the fetch holds the cache shared')
  assert.ok(shared < fetch.indexOf('flock -w 600 9'), 'before it takes its mirror')
  // The container's copy of a mirror, which reads the cache read-only, holds it shared too.
  const clone = cloneScript({ name: NAME, address: 'https://github.com/acme/app.git', folder: 'app', cache: CACHE })
  assert.ok(clone.includes('exec 8</studio-repos/.cache.lock; flock -s -w 600 8'))
  // Clear: alone, and only then anything removed, the lock itself kept.
  const clear = clearCacheLines()
  assert.ok(clear.indexOf('flock -x -w 900 9') < clear.indexOf('rm -rf'))
  assert.match(clear, /! -name \.cache\.lock /u)
})

test('Clear waits for a clone that holds the cache, then removes everything in it but the lock', async () => {
  const cache = mkdtempSync(join(scratch, 'clear-'))
  mkdirSync(join(cache, 'app-0123456789abcdef.git'))
  writeFileSync(join(cache, 'app-0123456789abcdef.git.lock'), '')
  const released = join(scratch, 'clear-released')
  // A stand-in flock that waits as the real one would while a clone holds the lock shared.
  const bin = fakeBin('clear-bin', {
    flock: `echo "$*" > "${join(scratch, 'clear-flock')}"; while [ ! -e "${released}" ]; do sleep 0.05; done`,
  })
  const child = spawn('/bin/sh', ['-c', clearCacheLines().replaceAll('/studio-repos', cache)], {
    env: { ...process.env, PATH: `${bin}:${process.env.PATH}` },
  })
  let out = ''
  child.stdout.on('data', (chunk: Buffer) => (out += chunk.toString('utf8')))
  const done = new Promise((resolve) => child.once('close', resolve))
  // Wait until the script has reached the lock, however slow the machine is, rather than for a set time.
  const flockSaid = join(scratch, 'clear-flock')
  for (const started = Date.now(); !(existsSync(flockSaid) && readFileSync(flockSaid, 'utf8').trim());) {
    if (Date.now() - started > 10_000) throw new Error('Clear never reached the lock.')
    await new Promise((resolve) => setTimeout(resolve, 20))
  }
  assert.equal(readFileSync(flockSaid, 'utf8').trim(), '-x -w 900 9')
  assert.ok(existsSync(join(cache, 'app-0123456789abcdef.git')), 'nothing is removed while the clone holds it')
  writeFileSync(released, '')
  await done
  assert.match(out, /^@@cleared yes$/mu)
  assert.equal(existsSync(join(cache, 'app-0123456789abcdef.git')), false)
  assert.equal(existsSync(join(cache, 'app-0123456789abcdef.git.lock')), false)
  assert.ok(existsSync(join(cache, '.cache.lock')), 'the lock itself stays')
})

test("the cache's size is read read-only, it is cleared writable, and a host with no cache has nothing to read", async () => {
  const size = repoCacheScript({ context: 'colima' })
  assert.match(size, / -v builddog-repos:\/studio-repos:ro "\$1" /u)
  assert.match(size, /--label builddog\.container=1 --cap-drop ALL --security-opt no-new-privileges -u node /u)
  assert.match(size, /image ls -q --filter label=builddog\.image=agent/u)
  assert.match(clearRepoCacheScript(), / -v builddog-repos:\/studio-repos "\$1" /u)
  assert.throws(() => repoCacheScript({ volume: 'other; id' }))
  assert.deepEqual(parseRepoCache('@@cache 2048 3\n'), { bytes: 2048 * 1024, mirrors: 3 })
  assert.equal(parseRepoCache('@@cache none\n'), null)
  const none = await runOnHost(runnerFor(fakeBin('no-cache', { docker: 'exit 1' })), repoCacheScript())
  assert.match(none.stdout, /^@@cache none$/mu)
  const noImage = await runOnHost(
    runnerFor(fakeBin('no-cache-image', { docker: 'case "$1" in volume) exit 0 ;; image) exit 0 ;; esac' })),
    clearRepoCacheScript(),
  )
  assert.match(noImage.stdout, /^@@cleared no-image$/mu)
})

test('whether GitHub is signed in is read from the logins volume, mounted read-only in a helper', () => {
  const script = gitHubSignedInScript({ loginsVolume: 'builddog-logins-test' })
  assert.match(script, /-v builddog-logins-test:\/studio-logins:ro /u)
  assert.match(script, /\/studio-logins\/gh\/hosts\.yml/u)
  assert.match(script, /--rm /u)
  // The containers that are made now share the logins alone, in a volume beside the older one.
  assert.match(gitHubSignedInScript(), /-v builddog-logins-shared:\/studio-logins:ro /u)
  assert.throws(() => gitHubSignedInScript({ loginsVolume: 'other' }))
})
