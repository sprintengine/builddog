// A container as a machine, for real (docs/design/container-chats.md):
// Docker on this computer asked in words, New container made from a
// Dockerfile built on first use, Studio's server installed in it and reached
// over `docker exec` (the SSH machines' install and relay, another exec
// channel), its home a volume of its own, what deleting it would lose read
// from inside, and only Studio's own removed, volume and all.
//
// Runs with STUDIO_TEST_DOCKER=1 and a Docker that answers. The image is a
// light stand-in for Studio's (no agent CLIs), built here; the Node archive is
// cached in STUDIO_TEST_CACHE (or the system temp directory).

import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { createHash, randomBytes } from 'node:crypto'
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, test } from 'vitest'

import { scaffoldModuleProject } from '../../../../packages/extension-sdk/src/scaffold'
import { CONTAINER_LABEL, unownedChatContainers } from '../../../shared/containers'
import { extensionAccess, type ExtensionApprovalRecord } from '../../modules/extension-approvals'
import { toThirdPartyModuleView } from '../../modules/third-party-module-view'
import { discoverUserModules } from '../../modules/user-module-registry'
import { SshEnvironments } from '../ssh/ssh-environments'
import { serverTreeDigest } from '../ssh/ssh-install'
import {
  containerImage,
  publishedImageName,
  RECIPE_LABEL,
  recipeDigest,
  SERVER_BASE,
  withServerLayer,
  type ContainerImage,
} from './container-image'
import { startChatContainerRest } from './chat-container-rest'
import { ContainerExtensions } from './container-extensions'
import { ContainerMachines } from './container-machines'
import { mirrorName } from './container-repos'

const DOCKER_TESTS = process.env.STUDIO_TEST_DOCKER === '1' && spawnSync('docker', ['info']).status === 0
const ROOT = join(__dirname, '..', '..', '..', '..')
const VERSION = (JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')) as { version: string }).version
const CACHE = process.env.STUDIO_TEST_CACHE || join(tmpdir(), 'se-ssh-node-cache')
const DOCKERFILE = readFileSync(join(__dirname, '__fixtures__', 'container-test.Dockerfile'), 'utf8')
const IMAGE: ContainerImage = {
  tag: `sprintengine-studio-agent:${createHash('sha256').update(DOCKERFILE).digest('hex').slice(0, 12)}`,
  dockerfile: DOCKERFILE,
  agents: [],
  refused: [],
}
let image = IMAGE
// A logins volume of this suite's own: Studio's real one on this Docker is never touched.
const LOGINS = `sprintengine-logins-suite-${randomBytes(4).toString('hex')}`
// And a repository cache of its own.
const REPOS = `sprintengine-repos-suite-${randomBytes(4).toString('hex')}`
// And agent caches of its own: one that installs, and one whose helper has no network.
const AGENTS = `sprintengine-agents-suite-${randomBytes(4).toString('hex')}`
const AGENTS_OFFLINE = `sprintengine-agents-suite-${randomBytes(4).toString('hex')}`
// The real image, slim, which this suite builds when it reaches the agent cache.
let slimImage: ContainerImage | null = null
// The stand-in with this build's server as its last layers, once the server is built.
let serverImage: ContainerImage | null = null

let scratch = ''
const made: string[] = []

const docker = (...args: string[]) => execFileSync('docker', args, { encoding: 'utf8', timeout: 60_000 }).trim()

beforeAll(() => {
  if (!DOCKER_TESTS) return
  scratch = mkdtempSync(join(tmpdir(), 'se-container-'))
  // The app root a development build reads its server tree from (`out/wsl-server`).
  execFileSync(
    process.execPath,
    [join(ROOT, 'scripts', 'build-server.mjs'), '--wsl', '--out-dir', join(scratch, 'app', 'out', 'wsl-server')],
    { cwd: ROOT, stdio: 'pipe' },
  )
}, 10 * 60_000)

afterAll(() => {
  for (const name of made) {
    spawnSync('docker', ['rm', '-f', name], { stdio: 'ignore' })
    spawnSync('docker', ['volume', 'rm', `${name}-home`], { stdio: 'ignore' })
  }
  // The stand-in image is this suite's own: removed with it. Studio's real image is never touched here.
  if (DOCKER_TESTS)
    for (const tag of [IMAGE.tag, ...(serverImage ? [serverImage.tag] : []), ...(slimImage ? [slimImage.tag] : [])])
      spawnSync('docker', ['image', 'rm', tag], { stdio: 'ignore' })
  if (DOCKER_TESTS) spawnSync('docker', ['volume', 'rm', LOGINS, REPOS, AGENTS, AGENTS_OFFLINE], { stdio: 'ignore' })
  if (scratch) rmSync(scratch, { recursive: true, force: true })
})

function setup(profile: string, options: { agents?: string; network?: string; published?: string } = {}) {
  const userData = join(scratch, profile)
  mkdirSync(userData, { recursive: true })
  mkdirSync(CACHE, { recursive: true })
  try {
    symlinkSync(CACHE, join(userData, 'ssh-runtime'))
  } catch {
    // Linked by an earlier test.
  }
  const changes: string[] = []
  const logged: string[] = []
  const machines = new SshEnvironments({
    userDataDir: userData,
    app: { version: VERSION, channel: 'latest' },
    packaged: false,
    resourcesDir: null,
    appRoot: join(scratch, 'app'),
    isDefaultProfile: true,
    startedBy: 'Studio on dev-macbook-air',
    broadcast: (channel) => changes.push(channel),
  })
  const containers = new ContainerMachines({
    machines,
    image: async () => image,
    hostLabel: (host) => (host.kind === 'local' ? 'this Mac' : host.machine),
    loginsVolume: LOGINS,
    reposVolume: REPOS,
    agentsVolume: options.agents ?? AGENTS,
    agentInstallNetwork: options.network ?? null,
    publishedImages: options.published ?? null,
    log: (message) => logged.push(message),
  })
  return { machines, containers, changes, logged }
}

test.skipIf(!DOCKER_TESTS)(
  'New container: made, reached over docker exec, its home kept on a volume, and deleted with what it would lose said first',
  async () => {
    const { machines, containers } = setup('made')
    const status = await containers.status({ kind: 'local' })
    assert.equal(status.state, 'ready', status.words)
    assert.match(status.words, /^Docker \S+ is running on this Mac/u)

    const created = await containers.create({ host: { kind: 'local' }, label: 'sandbox', clone: null })
    assert.ok(created.ok, created.ok ? '' : created.message)
    assert.equal(created.folder, null)
    const saved = machines.get(created.id)!
    const name = saved.container!.name
    made.push(name)
    assert.equal(saved.label, 'sandbox')
    assert.equal(saved.container!.provisioning, false)
    assert.equal(docker('inspect', '-f', `{{index .Config.Labels "${CONTAINER_LABEL}"}}`, name), '1')
    // Four mounts: its own home, a volume Studio labelled, the host's logins, and the host's
    // repository cache and agent cache, both read-only. No folder of the host's.
    assert.deepEqual(
      docker('inspect', '-f', '{{range .Mounts}}{{.Type}} {{.Name}} {{.Destination}} {{.RW}}\n{{end}}', name)
        .split('\n')
        .filter(Boolean)
        .sort(),
      [
        `volume ${LOGINS} /studio-logins true`,
        `volume ${name}-home /home/node true`,
        `volume ${REPOS} /studio-repos false`,
        `volume ${AGENTS} /studio-agents false`,
      ].sort(),
    )
    // Each CLI is pointed into the logins, and a CLI that keeps its login in the home is linked there.
    const env = docker('exec', '-u', 'node', name, 'sh', '-c', 'env')
    assert.match(env, /^CLAUDE_CONFIG_DIR=\/studio-logins\/claude$/mu)
    assert.match(env, /^XDG_CONFIG_HOME=\/studio-logins\/config$/mu)
    assert.equal(docker('exec', '-u', 'node', name, 'readlink', '/home/node/.kimi-code'), '/studio-logins/kimi-code')
    assert.equal(docker('volume', 'inspect', '-f', `{{index .Labels "${CONTAINER_LABEL}"}}`, `${name}-home`), '1')
    // No capability, and no way to gain one.
    assert.equal(docker('inspect', '-f', '{{json .HostConfig.CapDrop}}', name), '["ALL"]')
    assert.match(docker('inspect', '-f', '{{json .HostConfig.SecurityOpt}}', name), /no-new-privileges/u)

    // Studio's own server runs inside, reached as a machine over `docker exec`.
    const connection = machines.connection(created.id)
    assert.ok(connection, 'connected after create')
    assert.equal(connection.owner.welcome.environment.hostKind, 'ssh')
    assert.ok((await connection.owner.request('conversation.list', {})).conversations)
    assert.equal(machines.list().find((entry) => entry.id === created.id)?.stateText, 'Connected')
    // No credential of the host's is there.
    assert.doesNotMatch(env, /^(CLAUDE_CODE_OAUTH_TOKEN|GH_TOKEN|GITHUB_TOKEN|GIT_ASKPASS|SSH_AUTH_SOCK)=/mu)

    // A repository inside, with one branch pushed and one not.
    const inside = (command: string) => docker('exec', '-u', 'node', '-w', '/home/node', name, 'sh', '-c', command)
    inside(
      [
        'git init -q --bare -b main origin.git',
        'git clone -q origin.git work/app 2>/dev/null',
        'cd work/app',
        'git -c user.name=Dev -c user.email=dev@example.com commit -q --allow-empty -m first',
        'git push -q origin main',
        'git checkout -q -b agent/fix',
        'git -c user.name=Dev -c user.email=dev@example.com commit -q --allow-empty -m fix',
      ].join(' && '),
    )
    const unpushed = await containers.unpushed(created.id)
    assert.deepEqual(unpushed, {
      ok: true,
      branches: [{ repo: '/home/node/work/app', branch: 'agent/fix', commits: 1 }],
      dirty: [],
      detached: [],
      stashes: [],
      chats: 0,
    })
    // A clone never lands over a folder already there.
    const over = await containers.clone(created.id, 'acme/app')
    assert.equal(over.ok, false)
    assert.match(over.ok ? '' : over.message, /\/home\/node\/work\/app is already there/u)

    // Docker stopped it (Colima stopped overnight): the next connect starts it again, the repository kept.
    machines.disconnect(created.id)
    docker('stop', '-t', '1', name)
    const back = await machines.connect(created.id)
    assert.ok(back.ok, `reached again after a stop: ${back.ok ? '' : back.message}`)
    assert.equal(inside('git -C work/app log --format=%s agent/fix'), 'fix\nfirst')

    // Deleting: Studio's own only, its home volume with it.
    const foreign = 'sprintengine-fedcba9876543210'
    docker('run', '-d', '--name', foreign, IMAGE.tag)
    made.push(foreign)
    assert.ok((await machines.forget(created.id)).ok)
    assert.equal(spawnSync('docker', ['inspect', name], { stdio: 'ignore' }).status, 1, 'gone from Docker')
    assert.equal(spawnSync('docker', ['volume', 'inspect', `${name}-home`], { stdio: 'ignore' }).status, 1)
    assert.equal(machines.get(created.id), null, 'gone from the saved machines')
    assert.equal(
      docker('inspect', '-f', '{{.State.Running}}', foreign),
      'true',
      'a container without the label is left',
    )
    machines.shutdown()
  },
  15 * 60_000,
)

test.skipIf(!DOCKER_TESTS)(
  "a container on an image that carries the server installs nothing, and a second clone comes from the host's cache",
  async () => {
    const { machines, containers } = setup('fast')
    const tree = serverTreeDigest(join(scratch, 'app', 'out', 'wsl-server'))
    const withServer = withServerLayer(IMAGE, { version: VERSION, digest: tree })
    serverImage = withServer
    image = withServer
    const names: string[] = []
    const make = async (label: string) => {
      const created = await containers.create({ host: { kind: 'local' }, label, clone: null })
      assert.ok(created.ok, created.ok ? '' : created.message)
      const name = machines.get(created.id)!.container!.name
      made.push(name)
      names.push(name)
      return created.id
    }
    try {
      const first = await make('fast-one')
      assert.equal(machines.get(first)?.container?.serverInImage, true)
      // The server runs from the image's folder; nothing was installed in the home.
      const [name] = names
      const inside = (who: string, command: string) =>
        docker('exec', '-u', 'node', '-w', '/home/node', who, 'sh', '-c', command)
      assert.ok(machines.connection(first), 'connected after create')
      assert.match(inside(name!, `ls ${SERVER_BASE}`), new RegExp(`server-${VERSION.replace(/\./gu, '\\.')}`, 'u'))
      assert.equal(inside(name!, 'ls .local/share/sprintengine-studio | grep -c "^server-" || true'), '0')

      // A clone goes through the cache, and a second container's clone of it too.
      const address = 'https://github.com/octocat/Hello-World.git'
      const one = await containers.clone(first, address)
      assert.ok(one.ok, one.ok ? '' : one.message)
      const second = await make('fast-two')
      const two = await containers.clone(second, address)
      assert.ok(two.ok, two.ok ? '' : two.message)
      const mirror = `/studio-repos/${mirrorName(address, 'Hello-World')}`
      const clone = '/home/node/work/Hello-World'
      assert.equal(inside(names[1]!, `git -C ${mirror} rev-parse --is-bare-repository`), 'true')
      // The clone's remote is the repository itself, and nothing links it to the mirror.
      assert.equal(inside(names[1]!, `git -C ${clone} remote get-url origin`), address)
      assert.equal(inside(names[1]!, `test -e ${clone}/.git/objects/info/alternates && echo linked || echo own`), 'own')
      // A container cannot write to the cache.
      assert.notEqual(
        spawnSync('docker', ['exec', '-u', 'node', names[1]!, 'touch', `${mirror}/x`], { stdio: 'ignore' }).status,
        0,
      )
      // The mirror gone, the clone still has every object it needs.
      docker('run', '--rm', '-u', 'node', '-v', `${REPOS}:/studio-repos`, IMAGE.tag, 'rm', '-rf', mirror)
      inside(names[1]!, `git -C ${clone} fsck --no-progress --no-dangling && git -C ${clone} log -1 --format=%H`)
    } finally {
      image = IMAGE
      for (const id of machines.list().map((entry) => entry.id)) await machines.forget(id).catch(() => undefined)
      machines.shutdown()
    }
  },
  15 * 60_000,
)

test.skipIf(!DOCKER_TESTS)(
  "a place pulls its build's image from where it is published, and builds it when there is none or it is not this build's",
  async () => {
    const tree = serverTreeDigest(join(scratch, 'app', 'out', 'wsl-server'))
    serverImage = withServerLayer(IMAGE, { version: VERSION, digest: tree })
    image = serverImage
    const local = serverImage.tag
    // A registry of this suite's own on loopback, which Docker trusts without TLS; a port that Docker picks.
    const registry = `sprintengine-suite-registry-${randomBytes(4).toString('hex')}`
    docker('run', '-d', '--name', registry, '-p', '127.0.0.1::5000', 'registry:2')
    const port = docker('port', registry, '5000/tcp').split('\n')[0]!.split(':').pop()
    const repository = `127.0.0.1:${port}/sprintengine-suite-published`
    const published = publishedImageName(serverImage, repository)
    const untag = (...names: string[]) => spawnSync('docker', ['image', 'rm', ...names], { stdio: 'ignore' })
    // Publish the image that was built here under its published name, with the recipe label given.
    const publish = (recipe: string) => {
      execFileSync('docker', ['build', '-q', '-t', published, '--label', `${RECIPE_LABEL}=${recipe}`, '-'], {
        input: `FROM ${local}\n`,
        stdio: ['pipe', 'ignore', 'inherit'],
        timeout: 5 * 60_000,
      })
      docker('push', '-q', published)
      untag(published, local)
    }
    const { machines, containers, logged } = setup('published', { published: repository })
    const make = async (label: string) => {
      const steps: string[] = []
      const created = await containers.create(
        { host: { kind: 'local' }, label, clone: null, forChat: true },
        { onStep: (words) => steps.push(words) },
      )
      assert.ok(created.ok, created.ok ? '' : created.message)
      made.push(machines.get(created.id)!.container!.name)
      assert.ok(machines.connection(created.id), 'connected after create')
      assert.equal(machines.get(created.id)?.container?.serverInImage, true)
      // Deleted again, so that the image that it runs can be taken away for the next case.
      assert.ok((await machines.forget(created.id)).ok)
      return steps
    }
    const getting = "Downloading BuildDog's container image to this Mac…"
    const building = "Building BuildDog's container image on this Mac (the first time takes a few minutes)…"
    try {
      untag(local)
      // Nothing published under this build's tag (a development build): it is built, and the chat says both.
      assert.deepEqual(await make('published-none'), [
        'Checking Docker on this Mac…',
        getting,
        building,
        'Starting the container on this Mac…',
        "Starting BuildDog's server in the container…",
      ])
      assert.match(
        logged.join('\n'),
        /was not pulled to this Mac from 127\.0\.0\.1:\d+\/sprintengine-suite-published:/u,
      )

      // Published under this tag from another recipe: never used, and built instead.
      publish('cd'.repeat(32))
      assert.ok((await make('published-other')).includes(building))
      assert.match(logged.at(-1) ?? '', /its recipe label is not the one that this build works out/u)
      assert.notEqual(spawnSync('docker', ['image', 'inspect', published], { stdio: 'ignore' }).status, 0)

      // Published as this build's: pulled, kept under the build's own tag, and nothing is built.
      publish(recipeDigest(serverImage))
      assert.deepEqual(await make('published-pulled'), [
        'Checking Docker on this Mac…',
        getting,
        'Starting the container on this Mac…',
        "Starting BuildDog's server in the container…",
      ])
      assert.equal(
        docker('image', 'inspect', '-f', `{{index .Config.Labels "${RECIPE_LABEL}"}}`, local),
        recipeDigest(serverImage),
      )
      assert.equal(
        docker('image', 'inspect', '-f', '{{index .Config.Labels "sprintengine.studio.image"}}', local),
        'agent',
      )
      assert.notEqual(spawnSync('docker', ['image', 'inspect', published], { stdio: 'ignore' }).status, 0)

      // The place has it now: the next container neither downloads nor builds.
      const again = await make('published-again')
      assert.ok(!again.includes(getting) && !again.includes(building), again.join('\n'))
    } finally {
      image = IMAGE
      for (const id of machines.list().map((entry) => entry.id)) await machines.forget(id).catch(() => undefined)
      machines.shutdown()
      spawnSync('docker', ['rm', '-f', '-v', registry], { stdio: 'ignore' })
      untag(published)
    }
  },
  15 * 60_000,
)

test.skipIf(!DOCKER_TESTS)(
  'the repository cache: its size is read, and Clear waits for a clone that holds it before it empties it',
  async () => {
    const { machines, containers } = setup('cache')
    // The stand-in image, labelled as BuildDog's, is what the cache's helpers run.
    if (spawnSync('docker', ['image', 'inspect', IMAGE.tag], { stdio: 'ignore' }).status !== 0)
      execFileSync('docker', ['build', '-q', '-t', IMAGE.tag, '--label', 'sprintengine.studio.image=agent', '-'], {
        input: DOCKERFILE,
        stdio: ['pipe', 'ignore', 'inherit'],
        timeout: 10 * 60_000,
      })
    const holder = `sprintengine-suite-holder-${randomBytes(4).toString('hex')}`
    try {
      docker('volume', 'create', '--label', 'sprintengine.studio.repos=1', REPOS)
      docker(
        'run',
        '--rm',
        '-u',
        'node',
        '-v',
        `${REPOS}:/studio-repos`,
        IMAGE.tag,
        'sh',
        '-c',
        'mkdir -p /studio-repos/suite-0123456789abcdef.git && head -c 200000 /dev/urandom > /studio-repos/suite-0123456789abcdef.git/pack && touch /studio-repos/.cache.lock',
      )
      const before = await containers.repoCache({ kind: 'local' })
      assert.ok(before && before.mirrors >= 1 && before.bytes > 100_000, JSON.stringify(before))
      // A container copying a mirror holds the cache shared, through its read-only mount, for four seconds.
      docker(
        'run',
        '-d',
        '--name',
        holder,
        '--label',
        `${CONTAINER_LABEL}=1`,
        '-u',
        'node',
        '-v',
        `${REPOS}:/studio-repos:ro`,
        IMAGE.tag,
        'sh',
        '-c',
        'exec 8</studio-repos/.cache.lock; flock -s 8; echo held; sleep 4',
      )
      made.push(holder)
      for (let i = 0; i < 50 && !docker('logs', holder).includes('held'); i++)
        await new Promise((resolve) => setTimeout(resolve, 100))
      const started = Date.now()
      const cleared = await containers.clearRepoCache({ kind: 'local' })
      assert.ok(cleared.ok, cleared.ok ? '' : cleared.message)
      assert.ok(Date.now() - started >= 2_500, `Clear waited for the clone (${Date.now() - started} ms)`)
      const after = await containers.repoCache({ kind: 'local' })
      assert.equal(after?.mirrors, 0)
    } finally {
      machines.shutdown()
    }
  },
  15 * 60_000,
)

test.skipIf(!DOCKER_TESTS)(
  "whether GitHub is signed in is read from the place's logins volume",
  async () => {
    const { machines, containers } = setup('github')
    if (spawnSync('docker', ['image', 'inspect', IMAGE.tag], { stdio: 'ignore' }).status !== 0)
      execFileSync('docker', ['build', '-q', '-t', IMAGE.tag, '--label', 'sprintengine.studio.image=agent', '-'], {
        input: DOCKERFILE,
        stdio: ['pipe', 'ignore', 'inherit'],
        timeout: 10 * 60_000,
      })
    try {
      docker('volume', 'create', LOGINS)
      const write = (text: string) =>
        docker(
          'run',
          '--rm',
          '-v',
          `${LOGINS}:/studio-logins`,
          IMAGE.tag,
          'sh',
          '-c',
          `mkdir -p /studio-logins/config/gh && printf '${text}' > /studio-logins/config/gh/hosts.yml`,
        )
      write('')
      assert.equal(await containers.gitHubSignedIn({ kind: 'local' }), false)
      write('github.com:\\n    user: someone\\n')
      assert.equal(await containers.gitHubSignedIn({ kind: 'local' }), true)
    } finally {
      machines.shutdown()
    }
  },
  15 * 60_000,
)

test.skipIf(!DOCKER_TESTS)(
  "a chat deleted through its container's own server leaves the container with no owner: stopped, listed, and deleted",
  async () => {
    const { machines, containers } = setup('orphan')
    const created = await containers.create({ host: { kind: 'local' }, label: 'orphan', clone: null, forChat: true })
    assert.ok(created.ok, created.ok ? '' : created.message)
    const id = created.id
    const name = machines.get(id)!.container!.name
    made.push(name)
    const running = () => docker('inspect', '-f', '{{.State.Running}}', name) === 'true'
    const ask = (method: string, params: unknown) =>
      (machines.connection(id)!.owner.request as (method: string, params: unknown) => Promise<any>)(method, params)
    // The chat started there, and the record names it and its server, as ChatContainers writes it.
    const windowId = String((await ask('workspaceSync.snapshot', {})).state.primaryWorkspaceWindowId)
    const workspaceId = 'orphanchat0000000001'
    const folderPath = '/home/node/work'
    const started = await ask('workspaceSync.dispatch', {
      commandId: 'orphan-new-chat',
      windowId,
      command: {
        type: 'workspace.created',
        payload: {
          workspace: {
            ...{ id: workspaceId, name: 'orphan', mode: 'standard', folderPath, templateId: 'standard', agents: {} },
            layoutModel: { global: {}, borders: [], layout: { type: 'row', children: [] } },
            worktreeState: { containerPath: null, entries: {}, updatedAt: null },
            editorState: { openFiles: [], activeFilePath: null },
            createdAt: Date.now(),
          },
          windowId,
          insert: { kind: 'folder_head', folderPath },
        },
      },
    })
    assert.equal(started.ok, true, JSON.stringify(started))
    const environmentId = machines.connection(id)!.environmentId!
    machines.updateContainer(id, { chat: { workspaceId, environmentId } })
    let clock = Date.now()
    const said: string[] = []
    const rest = startChatContainerRest({
      list: () => machines.list(),
      connection: (each) => machines.connection(each) as never,
      onConnected: (listener) => machines.onConnected(listener),
      stop: (each) => machines.stopChatContainer(each),
      disown: (each) => machines.updateContainer(each, { chat: { workspaceId: null } }),
      now: () => clock,
      log: (message) => said.push(message),
      timing: { checkEveryMs: 60 * 60_000 },
    })
    const unowned = () => unownedChatContainers(machines.list()).map((each) => each.id)
    try {
      // Settled: stopped once it has rested, and still its chat's.
      await ask('conversation.settle', { workspaceId, commandId: 'orphan-settle' })
      await rest.check()
      assert.equal(running(), true, 'just connected: counted as used')
      clock += 24 * 60 * 60_000
      await rest.check()
      assert.equal(running(), false)
      assert.equal(machines.get(id)!.container!.chat!.workspaceId, workspaceId)
      assert.deepEqual(unowned(), [])
      assert.ok((await machines.startChatContainer(id)).ok)

      // Its server does not answer (its process frozen): nothing changes.
      docker('exec', name, 'pkill', '-STOP', '-f', 'server.cjs')
      try {
        await rest.check()
      } finally {
        docker('exec', name, 'pkill', '-CONT', '-f', 'server.cjs')
      }
      assert.match(said.at(-1) ?? '', /^Could not tell whether/u, 'its server was asked')
      assert.equal(running(), true)
      assert.equal(machines.get(id)!.container!.chat!.workspaceId, workspaceId)
      assert.deepEqual(unowned(), [])

      // A paired desktop deletes the chat through the container's own server.
      if (!machines.connection(id)) assert.ok((await machines.connect(id)).ok)
      await ask('conversation.delete', { workspaceId, commandId: 'orphan-delete' })
      await rest.check()
      assert.equal(running(), false, 'stopped at the next check')
      assert.deepEqual(unowned(), [id], 'listed as a container that no chat owns')
      // Delete, as its row in Settings does: the container and its home volume go.
      assert.ok((await machines.forget(id)).ok)
      assert.equal(spawnSync('docker', ['inspect', name], { stdio: 'ignore' }).status, 1)
      assert.equal(spawnSync('docker', ['volume', 'inspect', `${name}-home`], { stdio: 'ignore' }).status, 1)
    } finally {
      rest.stop()
      await machines.forget(id).catch(() => undefined)
      machines.shutdown()
    }
  },
  15 * 60_000,
)

test.skipIf(!DOCKER_TESTS)(
  "a container is given the desktop's approved extension, which waits there once its files change, rests while the desktop switches it off, and goes once the desktop uninstalls it",
  async () => {
    const { machines, containers } = setup('carry')
    const tree = serverTreeDigest(join(scratch, 'app', 'out', 'wsl-server'))
    serverImage = withServerLayer(IMAGE, { version: VERSION, digest: tree })
    image = serverImage
    // The desktop's extensions folder: the SDK's surface-panel template, installed from a folder.
    const project = join(scratch, 'carry-project')
    const scaffolded = await scaffoldModuleProject({
      dir: project,
      templateId: 'surface-panel',
      id: 'tasks',
      displayName: 'Tasks',
      sdkVersion: '0.0.0',
      templatesRoot: join(ROOT, 'packages', 'extension-sdk', 'templates'),
    })
    assert.equal(scaffolded.ok, true, JSON.stringify(scaffolded))
    const desktopRoot = join(scratch, 'carry-desktop-extensions')
    cpSync(join(project, 'extension'), join(desktopRoot, 'local.tasks'), { recursive: true })
    // How the desktop's server lists it once the person approved it, worked out as that server does.
    const approvals = new Map<string, ExtensionApprovalRecord>()
    const seen = (await discoverUserModules(desktopRoot, { approvals })).modules[0]!
    assert.equal(seen.standing.approval.state, 'pending')
    const fingerprint = seen.standing.approval.state === 'pending' ? seen.standing.approval.fingerprint : ''
    approvals.set('local.tasks', { fingerprint, access: extensionAccess(seen.extension, seen.standing.verifiedFiles) })
    let switchedOn = true
    const desktop = {
      request: async (method: string) =>
        method === 'extension.installed'
          ? {
              machine: 'mac-mini',
              modules: (await discoverUserModules(desktopRoot, { approvals })).modules.map((module) =>
                toThirdPartyModuleView(module),
              ),
            }
          : { modules: [{ id: 'local.tasks', enabled: switchedOn }] },
    }
    const logged: string[] = []
    // What the carry asked of the container's server, and every script that it ran through Docker's channel.
    const asked: string[] = []
    let dockerRuns = 0
    const carrier = new ContainerExtensions({
      desktop: () => desktop as never,
      moduleRoot: () => desktopRoot,
      machines: {
        get: (id) => machines.get(id),
        updateContainer: (id, patch) => machines.updateContainer(id, patch),
        docker: (host, engine) => {
          dockerRuns += 1
          return machines.docker(host, engine)
        },
        ownerClient: async (id, capability) => {
          const owner = await machines.ownerClient(id, capability)
          if (!owner.ok) return owner
          const client = owner.client
          const counted = Object.create(client) as typeof client
          counted.request = ((method: string, params: unknown) => {
            asked.push(method)
            return client.request(method as never, params as never)
          }) as typeof client.request
          return { ok: true, client: counted }
        },
      },
      log: (message) => logged.push(message),
    })
    try {
      const created = await containers.create({ host: { kind: 'local' }, label: 'carry', clone: null, forChat: true })
      assert.ok(created.ok, created.ok ? '' : created.message)
      const name = machines.get(created.id)!.container!.name
      made.push(name)
      const owner = await machines.ownerClient(created.id)
      assert.ok(owner.ok)
      const tasksThere = async () =>
        (await owner.client.request('extension.installed', {})).modules.find(
          (module) => module.manifest.id === 'local.tasks',
        )

      await carrier.carry(created.id)
      assert.deepEqual(logged, [])
      assert.deepEqual((await tasksThere())?.approval, { state: 'approved', fingerprint })
      const offered = await owner.client.request('extension.contributions', {})
      assert.ok(
        offered.extensions.some(
          (each) =>
            each.id === 'local.tasks' && each.extension.contributes.panels.some((panel) => panel.ui === 'surface'),
        ),
        'its surface panel is offered by the container',
      )
      // The files went over the desktop's own connection to the server, and nothing went through Docker's channel.
      assert.ok(asked.includes('uploads.begin'), asked.join(', '))
      assert.equal(dockerRuns, 0)
      // Nothing is left of the folder that the server unpacked them into.
      const inside = (command: string) => docker('exec', '-u', 'node', name, 'sh', '-c', command)
      const data = '/home/node/.local/share/sprintengine-studio/data'
      assert.equal(inside(`ls -A ${data}/extension-uploads | wc -l`).trim(), '0')
      assert.equal(inside('ls /tmp | grep -c builddog-extensions || true'), '0')

      // Carried again with nothing missing, as a start after a rest does: nothing is sent.
      asked.length = 0
      await carrier.carry(created.id)
      assert.deepEqual(asked, ['extension.installed', 'extension.list'])

      // A file changed inside the container: it waits there for an approval that it never gets.
      const folder = '/home/node/.local/share/sprintengine-studio/data/installed-extensions/local.tasks'
      inside(`echo '// changed' >> "$(find ${folder}/src -type f | head -1)"`)
      const changed = await tasksThere()
      assert.equal(changed?.approval.state, 'pending')
      assert.notEqual(changed?.approval.state === 'pending' ? changed.approval.fingerprint : '', fingerprint)

      // The next start brings back the files that were approved, and the approval holds for them again.
      await carrier.carry(created.id)
      assert.deepEqual((await tasksThere())?.approval, { state: 'approved', fingerprint })

      // Switched off on the desktop: it is switched off in the container, and
      // what it stored in the chat there is kept for when it comes back.
      const stored = '/home/node/.local/share/sprintengine-studio/data/module-storage/local.tasks'
      inside(`mkdir -p ${stored} && echo '[]' > ${stored}/tasks.chat.json`)
      const switchedThere = async () =>
        (await owner.client.request('extension.list', {})).modules.find((module) => module.id === 'local.tasks')
          ?.enabled
      switchedOn = false
      await carrier.carry(created.id)
      assert.ok(await tasksThere())
      assert.equal(await switchedThere(), false)
      switchedOn = true
      await carrier.carry(created.id)
      assert.equal(await switchedThere(), true)
      assert.equal(inside(`cat ${stored}/tasks.chat.json`), '[]')

      // Uninstalled on the desktop: the container no longer has it.
      rmSync(join(desktopRoot, 'local.tasks'), { recursive: true, force: true })
      await carrier.carry(created.id)
      assert.equal(await tasksThere(), undefined)
      assert.deepEqual(logged, [])
    } finally {
      image = IMAGE
      for (const id of machines.list().map((entry) => entry.id)) await machines.forget(id).catch(() => undefined)
      machines.shutdown()
    }
  },
  15 * 60_000,
)

test.skipIf(!DOCKER_TESTS)(
  "the agent cache: a chat's agent is installed once at a place for two chats at once, read-only in each container, a second agent reaches a running one, and an install that fails leaves nothing",
  async () => {
    const tree = serverTreeDigest(join(scratch, 'app', 'out', 'wsl-server'))
    slimImage = containerImage({ version: VERSION, digest: tree })
    image = slimImage
    const { machines, containers, logged } = setup('agents')
    const offline = setup('agents-offline', { agents: AGENTS_OFFLINE, network: 'none' })
    const inside = (who: string, command: string) =>
      docker('exec', '-u', 'node', '-w', '/home/node', who, 'sh', '-c', command)
    try {
      // Two chats on Codex at once, at a place whose cache is empty: one install, and the second waits for it.
      const said: string[][] = [[], []]
      const [one, two] = await Promise.all(
        ['agents-one', 'agents-two'].map((label, index) =>
          containers.create(
            { host: { kind: 'local' }, label, clone: null, forChat: true, agent: 'codex' },
            { onStep: (words) => said[index]!.push(words) },
          ),
        ),
      )
      // Both chats say that Codex is being installed: one installs it, and the other waits for that install.
      for (const steps of said)
        assert.ok(steps.includes('Installing Codex for the containers on this Mac…'), steps.join('\n'))
      assert.ok(one?.ok, one?.ok ? '' : one?.message)
      assert.ok(two?.ok, two?.ok ? '' : two?.message)
      const names = [one, two].map((made) => machines.get(made!.ok ? made!.id : '')!.container!.name)
      made.push(...names)
      assert.equal(
        logged.filter((line) => line.startsWith('Codex was installed in the agent cache')).length,
        1,
        logged.join('\n'),
      )
      assert.deepEqual(machines.get(one!.ok ? one!.id : '')!.container!.agents, ['codex'])
      // The command is on every PATH there: a plain exec, and a login shell as BuildDog's server and terminals use.
      assert.match(inside(names[0]!, 'codex --version'), /0\.169\.0/u)
      assert.equal(inside(names[1]!, "bash -lc 'command -v codex'"), '/usr/local/bin/codex')
      // The image itself holds no agent: what runs is in the cache, which no chat container can write to.
      assert.match(
        inside(names[0]!, 'readlink -f /usr/local/bin/codex'),
        /^\/studio-agents\/\.store\/codex-0\.169\.0-(arm64|amd64)\//u,
      )
      for (const attempt of [
        'touch /studio-agents/x',
        'rm -rf /studio-agents/.store',
        'ln -sfn /tmp /studio-agents/codex-0.169.0-arm64',
      ])
        assert.notEqual(
          spawnSync('docker', ['exec', '-u', 'node', names[0]!, 'sh', '-c', attempt], { stdio: 'ignore' }).status,
          0,
          attempt,
        )
      // Claude Code is not there yet; a second agent on it, started in the running chat, installs it, and the
      // container that is already running has it at once.
      assert.notEqual(spawnSync('docker', ['exec', '-u', 'node', names[0]!, 'sh', '-c', 'command -v claude']).status, 0)
      const second = await containers.installAgent(one!.ok ? one!.id : '', 'claude-code')
      assert.ok(second.ok, second.ok ? '' : second.message)
      assert.match(inside(names[0]!, 'claude --version'), /Claude Code/u)
      assert.match(inside(names[1]!, 'claude --version'), /Claude Code/u)
      // A third chat on Codex finds it in the cache, so installing it is no step of its making.
      const cachedSteps: string[] = []
      const three = await containers.create(
        { host: { kind: 'local' }, label: 'agents-three', clone: null, forChat: true, agent: 'codex' },
        { onStep: (words) => cachedSteps.push(words) },
      )
      assert.ok(three.ok, three.ok ? '' : three.message)
      made.push(machines.get(three.id)!.container!.name)
      assert.deepEqual(cachedSteps, [
        'Checking Docker on this Mac…',
        'Starting the container on this Mac…',
        "Starting BuildDog's server in the container…",
      ])

      // With no network for the helper: the chat's start fails in words, and nothing is left in that cache.
      const failed = await offline.containers.create({
        host: { kind: 'local' },
        label: 'agents-offline',
        clone: null,
        forChat: true,
        agent: 'codex',
      })
      assert.equal(failed.ok, false)
      assert.match(
        failed.ok ? '' : failed.message,
        /^Codex could not be installed for the containers on this Mac: .+ It will be tried again the next time that a chat starts it\.$/u,
      )
      assert.equal(offline.machines.list().filter((entry) => entry.container).length, 0)
      assert.equal(
        docker(
          'run',
          '--rm',
          '-v',
          `${AGENTS_OFFLINE}:/studio-agents`,
          slimImage.tag,
          'sh',
          '-c',
          'ls -A /studio-agents /studio-agents/.store | grep -v "[.]lock$" | grep -c codex || true',
        ),
        '0',
      )
    } finally {
      image = IMAGE
      for (const each of [machines, offline.machines]) {
        for (const id of each.list().map((entry) => entry.id)) await each.forget(id).catch(() => undefined)
        each.shutdown()
      }
    }
  },
  30 * 60_000,
)
