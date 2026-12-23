import { delimiter, dirname } from 'node:path'
import { afterAll, expect, test } from 'vitest'

import { CONTAINER_LABEL } from '../../../shared/containers'
import { agentRecipe } from './container-agents'
import { RECIPE_LABEL } from './container-image'
import { REPOS_ROOT } from './container-repos'
import {
  cloneLines,
  gitHubSignedInLines,
  installAgentLines,
  mirrorFetchLines,
  prepareChatLoginsLines,
  prepareLoginsLines,
  runContainerArgs,
  runContainerScript,
  unpushedLines,
} from './container-scripts'
import { removeStandIns, standInDocker } from './__fixtures__/docker-exe-stand-in'
import { dockerEnv } from './windows-docker-driver'

// Docker on Windows: each host step as direct calls to `docker.exe`, tested
// with a stand-in `docker.exe` that records its arguments and prints set
// answers (__fixtures__/docker-exe.cjs). A real Docker is never run.

afterAll(removeStandIns)

const NAME = 'builddog-0123456789abcdef'
const IMAGE = 'builddog-agent:abc123'
const T = { timeoutMs: 10_000 }

test('Docker on Windows that answers with Linux containers is ready, on its own context, and says so', async () => {
  const { driver, args } = standInDocker([
    { when: 'version', stdout: '29.1.3 linux\r\n' },
    { when: 'context show', stdout: 'desktop-linux\r\n' },
    { when: `image inspect ${IMAGE}`, stdout: '[]' },
  ])
  const { status } = await driver.status({ image: IMAGE, context: null, where: 'this PC' }, T)
  expect(status).toMatchObject({
    state: 'ready',
    version: '29.1.3',
    context: 'desktop-linux',
    imageReady: true,
    dockerOnWindows: true,
  })
  expect(status.words).toBe('Docker 29.1.3 is running on this PC.')
  expect(args()).toEqual([
    ['version', '--format', '{{.Server.Version}} {{.Server.Os}}'],
    ['context', 'show'],
    ['image', 'inspect', IMAGE],
  ])
})

test('Docker on Windows set to Windows containers is not ready, and one that does not answer is not running', async () => {
  const windows = standInDocker([{ when: 'version', stdout: '29.1.3 windows\n' }])
  const asked = await windows.driver.status({ image: IMAGE, context: null, where: 'this PC' }, T)
  expect(asked.status.state).toBe('unusable')
  expect(asked.status.words).toMatch(/Docker on this PC is set to Windows containers, but BuildDog needs/u)

  const stopped = standInDocker([{ when: 'version', stderr: 'error during connect\n', code: 1 }])
  const notRunning = await stopped.driver.status({ image: IMAGE, context: null, where: 'this PC' }, T)
  expect(notRunning.status.state).toBe('not-running')
  expect(notRunning.said).toBe('error during connect')
})

test("a container is started with the same Docker words that the shell's script spells, volumes first", async () => {
  const input = { name: NAME, image: IMAGE, machineId: '0123456789abcdef', context: 'desktop-linux' }
  const { driver, args } = standInDocker([{ when: '--context desktop-linux', stdout: 'made\n' }])
  expect(await driver.run(input, T)).toEqual({ ok: true })
  const expected = runContainerArgs(input)
  expect(args()).toEqual([...expected.volumes, expected.run].map((each) => ['--context', 'desktop-linux', ...each]))
  // Each call is a line of the script, word for word.
  const script = runContainerScript(input)
  for (const each of args()) expect(script).toContain(`docker ${each.join(' ')} >/dev/null || exit 4`)

  const refused = standInDocker([
    { when: 'volume create', stdout: 'made\n' },
    { when: 'run -d', stderr: 'docker: Error response from daemon: Conflict.\n', code: 125 },
  ])
  expect(await refused.driver.run({ ...input, context: null }, T)).toEqual({
    ok: false,
    timedOut: false,
    said: 'docker: Error response from daemon: Conflict.',
  })
})

test('a script that runs inside a container stays one argument, as it does in the shell', async () => {
  const { driver, args } = standInDocker([{ when: 'exec', code: 0 }])
  expect(await driver.prepareLogins(NAME, null, T)).toEqual({ ok: true })
  expect(args()).toEqual([['exec', '-u', 'node', '-e', 'HOME=/home/node', NAME, 'sh', '-c', prepareLoginsLines()]])
  expect(await driver.prepareLogins(NAME, null, { ...T, chat: { cli: 'codex' } })).toEqual({ ok: true })
  expect(args()[1]!.at(-1)).toBe(prepareChatLoginsLines('codex'))
})

test("a published image is kept under the build's tag only when its recipe is this build's", async () => {
  const published = 'ghcr.io/sprintengine/builddog-container:0123456789ab'
  const recipe = 'a'.repeat(64)
  const input = { published, image: IMAGE, recipe, context: null }
  const template = `{{ index .Config.Labels "${RECIPE_LABEL}" }}`

  const ok = standInDocker([
    { when: 'pull', stdout: `${published}\n` },
    { when: 'image inspect', stdout: `${recipe}\n` },
    { when: 'tag' },
    { when: 'image rm' },
  ])
  expect(await ok.driver.pull(input, T)).toEqual({ pulled: 'ok', timedOut: false, said: '' })
  expect(ok.args()).toEqual([
    ['pull', '-q', published],
    ['image', 'inspect', '--format', template, published],
    ['tag', published, IMAGE],
    ['image', 'rm', published],
  ])

  const other = standInDocker([
    { when: 'pull', stdout: `${published}\n` },
    { when: 'image inspect', stdout: `${'b'.repeat(64)}\n` },
    { when: 'image rm' },
  ])
  expect((await other.driver.pull(input, T)).pulled).toBe('mismatch')
  expect(other.args().map((each) => each[0])).toEqual(['pull', 'image', 'image'])

  const refused = standInDocker([{ when: 'pull', stderr: 'Error response from daemon: denied\n', code: 1 }])
  expect(await refused.driver.pull(input, T)).toEqual({
    pulled: 'failed',
    timedOut: false,
    said: 'Error response from daemon: denied',
  })
})

test('the image is built from a context sent on stdin, whole', async () => {
  const archive = Buffer.from([0x1f, 0x8b, 8, 0, 1, 2, 3, 4, 5, 0xff])
  const { driver, calls } = standInDocker([{ when: 'build', stdout: 'sha256:abc\n' }])
  expect(await driver.buildFromContext({ image: IMAGE, archive, context: null }, T)).toEqual({ ok: true })
  expect(calls().map(({ args, stdin }) => ({ args, stdin }))).toEqual([
    { args: ['build', '-q', '-t', IMAGE, '--label', 'builddog.image=agent', '-'], stdin: archive },
  ])
})

test("a container is removed only when it carries Studio's label, and called gone only when Docker says so", async () => {
  const label = `{{index .Config.Labels "${CONTAINER_LABEL}"}}`
  const noDocker = standInDocker([{ when: 'version', code: 1 }])
  expect((await noDocker.driver.remove(NAME, null, T)).removed).toBe('no-docker')

  const gone = standInDocker([
    { when: 'version', stdout: '29\n' },
    { when: 'inspect', stderr: `error: no such object: ${NAME}\n`, code: 1 },
    { when: 'volume inspect', stdout: '1\n' },
    { when: 'volume rm' },
  ])
  expect((await gone.driver.remove(NAME, null, T)).removed).toBe('absent')
  expect(gone.args()).toContainEqual(['volume', 'rm', `${NAME}-home`])

  const notOurs = standInDocker([
    { when: 'version', stdout: '29\n' },
    { when: 'inspect', stdout: '\n' },
  ])
  expect((await notOurs.driver.remove(NAME, null, T)).removed).toBe('not-ours')
  expect(notOurs.args().some((each) => each[0] === 'rm')).toBe(false)

  const ours = standInDocker([
    { when: 'version', stdout: '29\n' },
    { when: 'inspect', stdout: '1\r\n' },
    { when: 'rm -f' },
    { when: 'volume inspect', stdout: '\n' },
  ])
  expect(await ours.driver.remove(NAME, null, T)).toEqual({ removed: 'yes', timedOut: false, said: '' })
  expect(ours.args()).toEqual([
    ['version', '--format', '{{.Server.Version}}'],
    ['inspect', '-f', label, NAME],
    ['rm', '-f', NAME],
    // A home volume without Studio's label is left.
    ['volume', 'inspect', '-f', `{{index .Labels "${CONTAINER_LABEL}"}}`, `${NAME}-home`],
  ])

  const failed = standInDocker([
    { when: 'version', stdout: '29\n' },
    { when: 'inspect', stderr: 'permission denied\n', code: 1 },
  ])
  expect(await failed.driver.remove(NAME, null, T)).toEqual({
    removed: 'failed',
    timedOut: false,
    said: 'permission denied',
  })
})

test("a chat's container is stopped only when it is Studio's", async () => {
  const ours = standInDocker([{ when: 'inspect', stdout: '1\n' }, { when: 'stop' }])
  expect(await ours.driver.stop(NAME, null, T)).toEqual({ stopped: 'yes', said: '' })
  expect(ours.args()[1]).toEqual(['stop', '-t', '10', NAME])
  const gone = standInDocker([{ when: 'inspect', stderr: `Error: No such container: ${NAME}\n`, code: 1 }])
  expect((await gone.driver.stop(NAME, null, T)).stopped).toBe('absent')
  const other = standInDocker([{ when: 'inspect', stdout: '\n' }])
  expect((await other.driver.stop(NAME, null, T)).stopped).toBe('not-ours')
})

test('an agent is installed into the agent cache by a helper, and its install is told as it starts', async () => {
  const agent = agentRecipe('claude-code')!
  const { driver, args } = standInDocker([
    { when: 'volume create' },
    { when: 'run --rm', stdout: '@@agent installing\n@@agent installed\n' },
  ])
  let told = 0
  const installed = await driver.installAgent(
    { agent, image: IMAGE, context: null },
    { ...T, onInstalling: () => (told += 1) },
  )
  expect(installed).toEqual({ installed: 'installed', timedOut: false, said: '' })
  expect(told).toBe(1)
  expect(args()[1]!.slice(-3)).toEqual(['sh', '-c', installAgentLines(agent)])
})

test('a clone goes through the cache: a helper fetches the address into its mirror, then the container copies it', async () => {
  const path = '/home/node/work/repo'
  const cache = { image: IMAGE, mirror: 'repo-0a1b.git' }
  const address = "https://example.com/acme/it's-a-repo.git"
  const { driver, args } = standInDocker([
    { when: 'start' },
    { when: 'exec -u node -e HOME=/home/node -w /home/node builddog-0123456789abcdef test', code: 1 },
    { when: 'volume create' },
    { when: 'run --rm' },
    { when: 'exec', stdout: `@@cache used\n@@clone ok ${path}\n` },
  ])
  const cloned = await driver.clone({ name: NAME, address, folder: 'repo', context: null, cache }, T)
  expect(cloned).toMatchObject({ path, exists: null, cacheFailed: null })
  const calls = args()
  expect(calls[0]).toEqual(['start', NAME])
  // The address is one argument everywhere, quotes and all.
  expect(calls[3]!.slice(-5)).toEqual(['sh', '-c', mirrorFetchLines(cache.mirror), 'sh', address])
  expect(calls[4]!.slice(-6)).toEqual(['sh', '-c', cloneLines(path), 'sh', address, `${REPOS_ROOT}/${cache.mirror}`])

  const direct = standInDocker([
    { when: 'start' },
    { when: 'exec -u node -e HOME=/home/node -w /home/node builddog-0123456789abcdef test', code: 1 },
    { when: 'volume create' },
    { when: 'run --rm', stderr: 'fatal: could not read Username\n', code: 3 },
    { when: 'exec', stderr: 'fatal: repository not found\n', code: 128 },
  ])
  const failed = await direct.driver.clone({ name: NAME, address, folder: 'repo', context: null, cache }, T)
  expect(failed).toMatchObject({
    path: null,
    cacheFailed: 'fatal: could not read Username',
    said: 'fatal: repository not found',
  })
  // Without the mirror, the container clones directly.
  expect(direct.args()[4]!.at(-1)).toBe('')

  const there = standInDocker([{ when: 'start' }, { when: 'exec' }])
  expect(await there.driver.clone({ name: NAME, address, folder: 'repo', context: null, cache }, T)).toMatchObject({
    exists: path,
  })
})

test('the repository cache and the GitHub sign-in are read in a helper from an image that BuildDog built', async () => {
  const cache = standInDocker([
    { when: 'volume inspect' },
    { when: 'image ls', stdout: '0123456789ab\nfedcba987654\n' },
    { when: 'run --rm', stdout: '@@cache 12 3\n' },
  ])
  expect(await cache.driver.repoCache({}, T)).toEqual({
    cache: { bytes: 12 * 1024, mirrors: 3 },
    failed: false,
    said: '',
  })
  expect(cache.args()[2]).toContain(`builddog-repos:${REPOS_ROOT}:ro`)
  expect(cache.args()[2]).toContain('0123456789ab')

  const none = standInDocker([{ when: 'volume inspect', code: 1 }])
  expect(await none.driver.repoCache({}, T)).toEqual({ cache: null, failed: false, said: '' })
  expect((await none.driver.clearRepoCache({}, T)).cleared).toBe('none')

  const signedIn = standInDocker([
    { when: 'volume inspect' },
    { when: 'image ls', stdout: '0123456789ab\n' },
    { when: 'run --rm', stdout: '@@github yes\n' },
  ])
  expect(await signedIn.driver.gitHubSignedIn({}, T)).toBe(true)
  expect(signedIn.args()[2]!.slice(-3)).toEqual(['sh', '-c', gitHubSignedInLines()])
  const noImage = standInDocker([{ when: 'volume inspect' }, { when: 'image ls' }])
  expect(await noImage.driver.gitHubSignedIn({}, T)).toBe(false)
})

test('unpushed work is looked for in a container that is started for it, and stopped again after', async () => {
  const { driver, args } = standInDocker([
    { when: 'inspect', stdout: 'false\n' },
    { when: 'start' },
    { when: 'exec', stdout: '@@branch 2\t/home/node/work/repo\tfeature\n@@done\n' },
    { when: 'stop' },
  ])
  const found = await driver.unpushed(NAME, null, T)
  expect(found.work?.branches).toEqual([{ repo: '/home/node/work/repo', branch: 'feature', commits: 2 }])
  expect(args().map((each) => each[0])).toEqual(['inspect', 'start', 'exec', 'stop'])
  expect(args()[2]!.at(-1)).toBe(unpushedLines())
})

test("the chat's channel starts the container, then its pipes are a shell's inside it, with nothing written lost", async () => {
  const { driver, args } = standInDocker([{ when: 'start' }, { when: 'exec -i', echo: true }])
  const channel = driver.execChannel(NAME, null)
  // Written before the exec is under way: held, then delivered whole.
  channel.stdin.write('echo hello\n')
  let out = ''
  channel.stdout.on('data', (chunk: Buffer) => (out += chunk.toString('utf8')))
  const closed = new Promise<number | null>((resolve) => channel.once('close', resolve))
  setTimeout(() => channel.stdin.end('exit\n'), 300)
  expect(await closed).toBe(0)
  expect(out).toBe('echo hello\nexit\n')
  expect(args()).toEqual([
    ['start', NAME],
    ['exec', '-i', '-u', 'node', '-w', '/home/node', '-e', 'HOME=/home/node', NAME, 'sh', '-s'],
  ])

  const refused = standInDocker([{ when: 'start', stderr: `Error: No such container: ${NAME}\n`, code: 1 }])
  const gone = refused.driver.execChannel(NAME, null)
  let said = ''
  gone.stderr.on('data', (chunk: Buffer) => (said += chunk.toString('utf8')))
  expect(await new Promise((resolve) => gone.once('close', resolve))).toBe(125)
  expect(said).toMatch(/No such container/u)
  expect(refused.args()).toHaveLength(1)
})

test('a container made under a context names it on every call', async () => {
  const { driver, args } = standInDocker([{ when: '--context', stdout: '1\n' }])
  await driver.stop(NAME, 'desktop-linux', T)
  expect(args().every((each) => each[0] === '--context' && each[1] === 'desktop-linux')).toBe(true)
})

test('Start opens Docker Desktop and waits until Docker answers', async () => {
  let opened = 0
  const { driver } = standInDocker(
    [
      { when: 'version', after: 2, stdout: '29.1.3\n' },
      { when: 'version', stderr: 'error during connect\n', code: 1 },
    ],
    { openDockerDesktop: async () => void (opened += 1), pollMs: 10 },
  )
  expect(await driver.startDocker(T)).toEqual({ ok: true })
  expect(opened).toBe(1)

  const missing = standInDocker([], {
    openDockerDesktop: () => Promise.reject(new Error('Couldn’t find Docker Desktop on this PC.')),
  })
  expect(await missing.driver.startDocker(T)).toEqual({
    ok: false,
    timedOut: false,
    said: 'Couldn’t find Docker Desktop on this PC.',
  })

  const never = standInDocker([{ when: 'version', stderr: 'error during connect\n', code: 1 }], {
    openDockerDesktop: async () => undefined,
    pollMs: 10,
  })
  expect(await never.driver.startDocker({ timeoutMs: 500 })).toEqual({
    ok: false,
    timedOut: true,
    said: 'error during connect',
  })
})

test('a call that runs out of time ends with everything that docker.exe started, near its deadline', async () => {
  // As `docker build` on Docker Desktop does: a child that holds the same stdout and does not end.
  const { driver, calls } = standInDocker([{ when: 'build', hang: true }])
  const started = Date.now()
  const built = await driver.build({ image: IMAGE, dockerfile: 'FROM scratch', context: null }, { timeoutMs: 1_000 })
  expect(built).toMatchObject({ ok: false, timedOut: true })
  expect(Date.now() - started).toBeLessThan(4_000)
  const child = calls()[0]?.child
  expect(child).toBeGreaterThan(0)
  await new Promise((resolve) => setTimeout(resolve, 200))
  expect(() => process.kill(child!, 0)).toThrow()
})

test('docker.exe runs with its own folder first on PATH, so that Docker finds the helpers beside it', async () => {
  const { driver, calls } = standInDocker([{ when: 'version', stdout: '29.1.3 linux\n' }, { when: 'context show' }])
  await driver.status({ image: IMAGE, context: null, where: 'this PC' }, T)
  expect(calls()[0]?.path).toBe(dirname(process.execPath))
  expect(dockerEnv({ Path: 'C:\\Windows', HOME: 'h' }, process.execPath)).toEqual({
    HOME: 'h',
    PATH: [dirname(process.execPath), 'C:\\Windows'].join(delimiter),
  })
})
