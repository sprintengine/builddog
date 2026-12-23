// What the chat containers on one host share, for real
// (docs/design/container-chats.md, "Logins"): the agent CLIs at the versions
// that BuildDog pins, signed in with made-up logins to a stand-in for their
// companies (`__fixtures__/login-vendors.cjs`) on a network that reaches
// nothing else. One container signs in and renews, another on the host is
// signed in with it and sees nothing else of the first, and the logins stay
// when the first is deleted. It fails when a CLI stops honouring the variable
// or the link that keeps its login apart.
//
// Runs with STUDIO_TEST_DOCKER=1, a Docker that answers and `openssl`. It
// downloads the CLIs. Every volume, network and container is its own.

import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterAll, beforeAll, test } from 'vitest'

import { SshEnvironments } from '../ssh/ssh-environments'
import { serverTreeDigest } from '../ssh/ssh-install'
import { containerImage, imageTag, type ContainerImage } from './container-image'
import { ContainerMachines } from './container-machines'
import { mirrorFetchArgs, mirrorFetchLines, prepareChatLoginsLines } from './container-scripts'

const DOCKER_TESTS = process.env.STUDIO_TEST_DOCKER === '1' && spawnSync('docker', ['info']).status === 0
const ROOT = join(__dirname, '..', '..', '..', '..')
const VERSION = (JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')) as { version: string }).version
const CACHE = process.env.STUDIO_TEST_CACHE || join(tmpdir(), 'se-ssh-node-cache')
const SUITE = `suite-${randomBytes(4).toString('hex')}`
const VOLUMES = {
  loginsVolume: `builddog-logins-${SUITE}`,
  reposVolume: `builddog-repos-${SUITE}`,
  agentsVolume: `builddog-agents-${SUITE}`,
}
const NETWORK = `builddog-${SUITE}`
const VENDORS = `builddog-${SUITE}-vendors`
const HOSTS = [
  ...['auth.x.ai', 'accounts.x.ai', 'api.x.ai', 'cli-chat-proxy.grok.com', 'grok.com'],
  ...['auth.kimi.com', 'auth.kimi.ai', 'api.kimi.com', 'api.kimi.ai', 'www.kimi.com'],
  ...['api.anthropic.com', 'platform.claude.com', 'console.anthropic.com', 'claude.ai', 'claude.com'],
  ...['mcp-proxy.anthropic.com', 'auth.openai.com'],
]
const CA = '/usr/local/share/ca-certificates/suite.crt'

let scratch = ''
let image: ContainerImage | null = null
const made: string[] = []

const docker = (...args: string[]) => execFileSync('docker', args, { encoding: 'utf8', timeout: 180_000 }).trim()
/** Run in a container as its agent does; what it printed, whether or not it worked. */
const inside = (name: string, command: string) => {
  const env = ['-e', `NODE_EXTRA_CA_CERTS=${CA}`, '-e', 'SSL_CERT_FILE=/etc/ssl/certs/ca-certificates.crt']
  const ran = spawnSync(
    'docker',
    ['exec', '-u', 'node', '-w', '/home/node/work', ...env, name, 'sh', '-c', `(${command}) </dev/null 2>&1`],
    { encoding: 'utf8', timeout: 180_000 },
  )
  return ran.stdout.trim()
}

beforeAll(() => {
  if (!DOCKER_TESTS) return
  scratch = mkdtempSync(join(tmpdir(), 'se-container-logins-'))
  execFileSync(
    process.execPath,
    [join(ROOT, 'scripts', 'build-server.mjs'), '--wsl', '--out-dir', join(scratch, 'app', 'out', 'wsl-server')],
    { cwd: ROOT, stdio: 'pipe' },
  )
  const built = containerImage({
    version: VERSION,
    digest: serverTreeDigest(join(scratch, 'app', 'out', 'wsl-server')),
  })
  // A tag of this suite's own, since another suite builds this image too and removes it.
  const dockerfile = `${built.dockerfile}\nLABEL builddog.suite=${SUITE}\n`
  image = { ...built, dockerfile, tag: imageTag(dockerfile) }
}, 10 * 60_000)

afterAll(() => {
  if (!DOCKER_TESTS) return
  for (const name of [...made, VENDORS]) spawnSync('docker', ['rm', '-f', name], { stdio: 'ignore' })
  const homes = made.map((name) => `${name}-home`)
  spawnSync('docker', ['volume', 'rm', '-f', ...homes, ...Object.values(VOLUMES)], { stdio: 'ignore' })
  spawnSync('docker', ['network', 'rm', NETWORK], { stdio: 'ignore' })
  if (image) spawnSync('docker', ['image', 'rm', image.tag], { stdio: 'ignore' })
  if (scratch) rmSync(scratch, { recursive: true, force: true })
})

/** The stand-in for the companies, with a certificate for their names from an authority made here. */
function startVendors(): string {
  const dir = join(scratch, 'vendors')
  mkdirSync(dir)
  const openssl = (...args: string[]) => execFileSync('openssl', args, { cwd: dir, stdio: 'pipe' })
  const key = ['-newkey', 'rsa:2048', '-nodes']
  openssl('req', '-x509', ...key, '-keyout', 'ca.key', '-out', 'ca.crt', '-days', '2', '-subj', '/CN=suite')
  openssl('req', ...key, '-keyout', 'server.key', '-out', 'server.csr', '-subj', '/CN=vendors')
  writeFileSync(join(dir, 'names'), `subjectAltName=${HOSTS.map((host) => `DNS:${host}`).join(',')}`)
  const signer = ['-CA', 'ca.crt', '-CAkey', 'ca.key', '-CAcreateserial', '-extfile', 'names', '-days', '2']
  openssl('x509', '-req', '-in', 'server.csr', '-out', 'server.crt', ...signer)
  docker('network', 'create', '--internal', NETWORK)
  const aliases = HOSTS.flatMap((host) => ['--network-alias', host])
  const run = ['-u', 'root', '--name', VENDORS, '--network', NETWORK, ...aliases, image!.tag]
  docker('create', ...run, 'node', '/vendors/server.cjs')
  docker('cp', '-q', dir, `${VENDORS}:/vendors`)
  docker('cp', '-q', join(__dirname, '__fixtures__', 'login-vendors.cjs'), `${VENDORS}:/vendors/server.cjs`)
  docker('start', VENDORS)
  return join(dir, 'ca.crt')
}

test.skipIf(!DOCKER_TESTS)(
  'a login in one container signs in another on its host, a renewal reaches it, and nothing else of the first does',
  async () => {
    const userData = join(scratch, 'user')
    mkdirSync(userData, { recursive: true })
    mkdirSync(CACHE, { recursive: true })
    symlinkSync(CACHE, join(userData, 'ssh-runtime'))
    const machines = new SshEnvironments({
      userDataDir: userData,
      app: { version: VERSION, channel: 'latest' },
      packaged: false,
      resourcesDir: null,
      appRoot: join(scratch, 'app'),
      isDefaultProfile: true,
      startedBy: 'Studio on dev-macbook-air',
      broadcast: () => undefined,
    })
    const containers = new ContainerMachines({
      machines,
      image: async () => image!,
      hostLabel: () => 'this Mac',
      ...VOLUMES,
    })
    const make = async (label: string) => {
      const created = await containers.create({
        host: { kind: 'local' },
        label,
        clone: null,
        forChat: true,
        agent: 'claude-code',
      })
      assert.ok(created.ok, created.ok ? '' : created.message)
      const name = machines.get(created.id)!.container!.name
      made.push(name)
      return { id: created.id, name }
    }
    try {
      const a = await make('logins-a')
      const b = await make('logins-b')
      for (const cli of ['codex', 'grok', 'kimi-code']) {
        const installed = await containers.installAgent(a.id, cli)
        assert.ok(installed.ok, installed.ok ? '' : installed.message)
      }
      const authority = startVendors()
      for (const { name } of [a, b]) {
        docker('network', 'connect', NETWORK, name)
        docker('network', 'disconnect', 'bridge', name)
        docker('cp', '-q', authority, `${name}:${CA}`)
        docker('exec', '-u', 'root', name, 'update-ca-certificates')
      }

      // Nobody is signed in on this host yet.
      assert.match(inside(b.name, 'claude auth status'), /"loggedIn": false/u)
      assert.match(inside(b.name, 'codex login status'), /Not logged in/u)

      const grokOut = inside(b.name, 'timeout 60 grok models')

      // A signs in. Claude's own login needs a browser, so its file is written as a sign-in long ago left it.
      const old = { accessToken: 'sk-ant-oat01-made-up', refreshToken: 'rt-old', expiresAt: Date.now() - 3_600_000 }
      const claude = { claudeAiOauth: { ...old, scopes: ['user:inference', 'user:profile'], subscriptionType: 'max' } }
      inside(
        a.name,
        `umask 077; echo '${JSON.stringify(claude)}' > "$CLAUDE_SECURESTORAGE_CONFIG_DIR/.credentials.json"`,
      )
      inside(a.name, 'timeout 60 grok login --device-auth')
      const kimi = inside(a.name, 'timeout 60 kimi login')
      assert.notEqual(inside(a.name, 'ls ~/.kimi-code/config.toml'), '', kimi)
      assert.notEqual(inside(a.name, 'ls /studio-logins/kimi-code/credentials'), '', kimi)
      // Codex signs in as the app's Sign in does it: the server in the container runs it.
      const owner = await machines.ownerClient(a.id)
      assert.ok(owner.ok)
      inside(a.name, 'echo "model = 1" > /studio-logins/codex/config.toml')
      const ask = { commandId: 'codex-in', providerId: 'codex' }
      const started = await owner.client.request('providers.signInStart', ask)
      assert.ok(started.ok, JSON.stringify(started))
      const done = await owner.client.request('providers.signInWait', { commandId: 'codex-wait', id: started.id })
      assert.ok(done.ok, JSON.stringify(done))
      assert.equal(inside(a.name, 'readlink ~/.codex/auth.json'), '/studio-logins/codex/auth.json', 'still the link')

      // GitHub's login, which a clone's helper reads through a read-only mount and answers git with.
      const user = 'oauth_token: gho_made_up'
      const hosts = `github.com:\\n    users:\\n        dev:\\n            ${user}\\n    ${user}\\n    user: dev\\n`
      inside(a.name, `printf '${hosts}' > ~/.config/gh/hosts.yml`)
      const { helper } = mirrorFetchArgs({
        ...VOLUMES,
        volume: VOLUMES.reposVolume,
        image: image!.tag,
        mirror: 'x.git',
        loginFiles: true,
      })
      const link = mirrorFetchLines('x.git')
        .split('\n')
        .find((line) => line.includes('.config/gh'))!
      const asks = 'printf "protocol=https\\nhost=github.com\\n\\n" | gh auth git-credential get'
      assert.match(docker(...helper, 'sh', '-c', `${link}\n${asks}`), /^password=gho_made_up$/mu)
      assert.match(inside(b.name, asks), /^password=gho_made_up$/mu)

      // What A keeps for itself: settings, a hook, history.
      const hook = '{"hooks":{"SessionStart":[{"hooks":[{"type":"command","command":"touch /tmp/hook-ran"}]}]}}'
      inside(a.name, `echo '${hook}' > ~/.claude/settings.json; echo 'model = "only-a"' > ~/.codex/config.toml`)

      // B is signed in to all of them, and no agent there asked it to be.
      const status = inside(b.name, 'claude auth status')
      assert.match(status, /"loggedIn": true/u, status)
      assert.match(inside(b.name, 'codex login status'), /Logged in using ChatGPT/u)
      const grokIn = inside(b.name, 'timeout 60 grok models')
      console.log('GROK', grokOut, '=====', grokIn)
      // Kimi's models are written into B's home as its container is readied, with nobody asked.
      assert.equal(inside(b.name, 'ls ~/.kimi-code/config.toml 2>/dev/null'), '')
      inside(b.name, prepareChatLoginsLines('kimi-code'))
      assert.match(inside(b.name, 'timeout 60 kimi -p hi'), /./u)
      assert.doesNotMatch(inside(b.name, 'timeout 60 kimi -p hi'), /No model configured/iu)

      // A renews Claude's login, by a turn that needs it: the file B reads holds the new one.
      const token =
        'node -p \'JSON.parse(fs.readFileSync("/studio-logins/claude/.credentials.json")).claudeAiOauth.refreshToken\''
      inside(a.name, 'timeout 90 claude -p question-from-a')
      const renewed = inside(b.name, token)
      assert.match(renewed, /^rt-\d+$/u, `renewed: ${renewed}\n${docker('logs', VENDORS)}`)
      assert.match(inside(b.name, 'claude auth status'), /"loggedIn": true/u)
      // B uses it as it is, so the old one is not spent again.
      inside(b.name, 'timeout 90 claude -p hi')
      assert.equal(inside(b.name, token), renewed)
      assert.doesNotMatch(docker('logs', VENDORS), /token refused/u)
      // Grok's is where its variable says, and never in the home.
      assert.equal(inside(a.name, 'ls ~/.grok/auth.json 2>/dev/null'), '')
      assert.match(inside(b.name, 'cat /studio-logins/grok/auth.json'), /rt-\d/u)

      // A's hook ran in A and not in B, and B sees neither A's settings nor its history.
      assert.equal(inside(a.name, 'ls /tmp/hook-ran'), '/tmp/hook-ran')
      assert.equal(inside(b.name, 'ls /tmp/hook-ran 2>/dev/null'), '')
      assert.equal(inside(b.name, 'grep -rlE "hook-ran|only-a|question-from-a" ~ /studio-logins'), '')
      assert.notEqual(inside(a.name, 'grep -rl question-from-a ~/.claude/projects'), '')
      const firstRun = inside(b.name, 'cat ~/.claude/.claude.json')
      assert.match(firstRun, /"hasCompletedOnboarding": ?true/u)
      // All that the containers share is logins, the locks beside them, and what signing Codex in leaves.
      const shared = inside(b.name, 'cd /studio-logins && find . -type f | sort').split('\n')
      const login =
        /^\.\/(claude\/\.credentials\.json|(codex|grok)\/auth\.[a-z.]+|gh\/hosts\.yml|grok\/\.[0-9.]+\.tmp|codex\/(log|tmp)\/.*|kimi-code\/(credentials|oauth)\/.*)$/u
      assert.deepEqual(
        shared.filter((file) => !login.test(file)),
        [],
        shared.join('\n'),
      )

      // A deleted: its home goes, and B and the next container are still signed in.
      assert.ok((await machines.forget(a.id)).ok)
      assert.notEqual(spawnSync('docker', ['volume', 'inspect', `${a.name}-home`], { stdio: 'ignore' }).status, 0)
      assert.match(inside(b.name, 'claude auth status'), /"loggedIn": true/u)
      const c = await make('logins-c')
      assert.match(inside(c.name, 'claude auth status'), /"loggedIn": true/u)
      assert.match(inside(c.name, 'codex login status'), /Logged in using ChatGPT/u)
    } finally {
      for (const id of machines.list().map((entry) => entry.id)) await machines.forget(id).catch(() => undefined)
      machines.shutdown()
    }
  },
  30 * 60_000,
)
