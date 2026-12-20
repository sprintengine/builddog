// BuildDog's container image, built and checked for publishing.
//
// A chat container's image (docs/design/container-chats.md) is written by the
// app itself (src/main/environments/container/container-image.ts) and, until a
// release publishes it, built at each place where a container is made. The
// release workflow publishes the same image to the GitHub container registry,
// so that a place pulls it instead of building it. This script is how the
// workflow builds it: the app's own recipe and its own build context, made by
// the app's own code (bundled here with esbuild), so there is one recipe and not a second
// Dockerfile that could drift from it.
//
// The image's tag is the one that the app works out for itself: a digest of
// the recipe, which names the server's version and the digest of its tree. So
// the workflow must build the image from the very tree that the installers
// carry, and it does (release.yml builds the tree once and hands it to every
// job). A build whose tree is not that one has another tag, finds nothing
// published, and builds its image at the place as before.
//
// Nothing secret goes into the build. It is given no build arguments, no
// secrets and no credentials of any kind, only the context that the app sends
// a place, and the registry is signed in to only after the build and the scan.
//
//   node scripts/release/container-image.mjs plan --server-dir out/wsl-server [--expect-version X.Y.Z]
//       Print the image's names, one `key=value` a line, for $GITHUB_OUTPUT.
//   node scripts/release/container-image.mjs build --server-dir out/wsl-server --arch amd64|arm64 --name <image>
//       Build the image for one architecture into the local Docker, with its labels.
//   node scripts/release/container-image.mjs scan --name <image> --arch amd64|arm64
//       Check it: a secrets scan of its whole filesystem, its configuration and
//       its history, and check-image-layers.mjs on BuildDog's own layers.

import { spawn, spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { build } from 'esbuild'

import { checkImage, report } from './check-image-layers.mjs'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..')

/**
 * The secrets scanner: gitleaks, pinned to one release by the digest of its
 * multi-platform image, and run with no network.
 */
export const GITLEAKS_IMAGE =
  'ghcr.io/gitleaks/gitleaks:v8.30.1@sha256:c00b6bd0aeb3071cbcb79009cb16a60dd9e0a7c60e2be9ab65d25e6bc8abbb7f'

/** The architectures the image is published for, by Docker's name and the app's Node target. */
const ARCHES = { amd64: 'linux-x64', arm64: 'linux-arm64' }

/** The app's own code for the image, bundled once into this script's cache. */
async function appCode() {
  const outfile = join(ROOT, 'node_modules', '.cache', 'builddog', 'container-image.bundle.mjs')
  await build({
    stdin: {
      contents: [
        "export { containerImage, imageContextFiles, publishedImageName, recipeDigest, PUBLISHED_IMAGE_REPOSITORY, RECIPE_LABEL } from './src/main/environments/container/container-image'",
        "export { buildInstallArchive, ensureNodeBinary, serverTreeDigest } from './src/main/environments/ssh/ssh-install'",
        "export { IMAGE_LABEL } from './src/shared/containers'",
      ].join('\n'),
      resolveDir: ROOT,
      loader: 'ts',
    },
    bundle: true,
    platform: 'node',
    format: 'esm',
    target: 'node22',
    outfile,
    // The JSON a module reads is bundled; Electron is never reached from here.
    external: ['electron'],
    logLevel: 'silent',
  })
  return import(pathToFileURL(outfile).href)
}

/**
 * The image that the app makes from this server tree: the tree's version from
 * its own `build.json`, as the app's version is when the tree was built with
 * it, and its digest worked out as the app works it out.
 */
export async function planFor(serverDir, { expectVersion = null } = {}) {
  const app = await appCode()
  const dir = resolve(serverDir)
  const { version } = JSON.parse(readFileSync(join(dir, 'build.json'), 'utf8'))
  if (expectVersion && version !== expectVersion)
    throw new Error(`The server tree is version ${version}, not ${expectVersion}: it was built before the version was stamped.`)
  const image = app.containerImage({ version, digest: app.serverTreeDigest(dir) })
  return { app, dir, image, version }
}

/** The labels the published image carries: where it comes from and its licence, and the app's own two. */
export function labelsFor({ app, image, version }, env = process.env) {
  const repository = env.GITHUB_REPOSITORY || 'sprintengine/builddog'
  const server = env.GITHUB_SERVER_URL || 'https://github.com'
  // The commit that is checked out, which is the one released (GITHUB_SHA is main's head on a schedule).
  const revision = commitOf()
  return {
    'org.opencontainers.image.source': `${server}/${repository}`,
    'org.opencontainers.image.licenses': 'MIT',
    'org.opencontainers.image.title': 'BuildDog chat container',
    'org.opencontainers.image.description': "The image that BuildDog's chat containers run: Debian, Node, git and BuildDog's server.",
    'org.opencontainers.image.version': version,
    ...(revision ? { 'org.opencontainers.image.revision': revision } : {}),
    [app.IMAGE_LABEL]: 'agent',
    [app.RECIPE_LABEL]: app.recipeDigest(image),
  }
}

function commitOf() {
  const result = spawnSync('git', ['rev-parse', 'HEAD'], { cwd: ROOT, encoding: 'utf8' })
  return result.status === 0 ? result.stdout.trim() : null
}

/**
 * The build's context for one architecture, exactly as the app sends it to a
 * place: the SSH install's archive, with the pinned Node for that
 * architecture, the server tree, the Dockerfile and the install's markers.
 */
async function contextFor({ app, dir, image, version }, arch) {
  const target = ARCHES[arch]
  if (!target) throw new Error(`There is no image for ${arch}; the architectures are ${Object.keys(ARCHES).join(' and ')}.`)
  const cacheDir = process.env.STUDIO_NODE_CACHE || join(tmpdir(), 'builddog-image-node')
  mkdirSync(cacheDir, { recursive: true })
  const node = await app.ensureNodeBinary(target, { cacheDir, subject: 'the published image' })
  const archive = await app.buildInstallArchive({
    node: node.binary,
    // With the terminal module for its processor, as the app sends it.
    server: { dir, version, target },
    extra: app.imageContextFiles(image, node.digest),
  })
  return archive.tarGz
}

function run(command, args, { input = null, stdio = 'inherit' } = {}) {
  return new Promise((done, fail) => {
    const child = spawn(command, args, { stdio: [input ? 'pipe' : 'ignore', stdio, 'inherit'] })
    let out = ''
    if (stdio === 'pipe') child.stdout.on('data', (chunk) => (out += chunk))
    child.on('error', fail)
    child.on('close', (code) => (code === 0 ? done(out) : fail(new Error(`${command} ${args[0]} exited with ${code}.`))))
    if (input) child.stdin.end(input)
  })
}

/** Build the image for one architecture into the local Docker, from the context on stdin. */
export async function buildImage(plan, { arch, name }) {
  const context = await contextFor(plan, arch)
  const labels = Object.entries(labelsFor(plan)).flatMap(([key, value]) => ['--label', `${key}=${value}`])
  // Docker attaches a record of the build to an image by default, which names the run that built it and which
  // the scans below never read. The image is published without one, so that everything in it has been scanned.
  process.env.BUILDX_NO_DEFAULT_ATTESTATIONS = '1'
  await run('docker', ['build', '--platform', `linux/${arch}`, '-t', name, ...labels, '-'], { input: context })
}

/**
 * Pipe a tar stream from one command into gitleaks, which unpacks it in its
 * own container (no folder of this machine is mounted) and scans it there.
 */
function gitleaksOn(producer, label) {
  return new Promise((done, fail) => {
    const scanner = spawn(
      'docker',
      [
        'run',
        '-i',
        '--rm',
        '--network',
        'none',
        // The rules: gitleaks's own, with the two base-image files that image-gitleaks.toml allows.
        '-e',
        'GITLEAKS_CONFIG_TOML',
        '--entrypoint',
        'sh',
        GITLEAKS_IMAGE,
        '-c',
        // Device files and the kernel's folders are left out: they hold nothing and cannot be unpacked.
        'mkdir -p /tmp/scan && tar -x -o -C /tmp/scan --exclude dev --exclude proc --exclude sys 2>/dev/null; ' +
          'exec gitleaks dir /tmp/scan --no-banner --redact --verbose --max-target-megabytes 64 --exit-code 1',
      ],
      {
        stdio: ['pipe', 'inherit', 'inherit'],
        env: { ...process.env, GITLEAKS_CONFIG_TOML: readFileSync(join(ROOT, 'scripts', 'release', 'image-gitleaks.toml'), 'utf8') },
      },
    )
    producer.stdout.pipe(scanner.stdin)
    let produced = null
    producer.on('close', (code) => (produced = code))
    scanner.on('error', fail)
    scanner.on('close', (code) => {
      if (produced !== 0 && produced !== null) fail(new Error(`The ${label} could not be read for the secrets scan.`))
      else if (code === 0) done()
      else fail(new Error(`The secrets scan found something in the ${label} (gitleaks exited with ${code}).`))
    })
  })
}

/** A tar of named text files, made by tar itself from a scratch folder. */
function tarOf(files) {
  const dir = mkdtempSync(join(tmpdir(), 'image-meta-'))
  for (const [name, text] of Object.entries(files)) writeFileSync(join(dir, name), text)
  const child = spawn('tar', ['-c', '-C', dir, ...Object.keys(files)], { stdio: ['ignore', 'pipe', 'inherit'] })
  child.on('close', () => rmSync(dir, { recursive: true, force: true }))
  return child
}

/**
 * Scan an image before it is published. Both halves run, so that one failing
 * does not hide the other; the scan fails if either found anything.
 */
export async function scanImage({ name, arch }) {
  const failures = []
  // (a) A secrets scan of the whole filesystem, and of the configuration, labels, environment and history.
  const container = (await run('docker', ['create', '--platform', `linux/${arch}`, name, 'true'], { stdio: 'pipe' })).trim()
  try {
    await gitleaksOn(spawn('docker', ['export', container], { stdio: ['ignore', 'pipe', 'inherit'] }), 'filesystem')
    console.log('The secrets scan found nothing in the filesystem.')
  } catch (error) {
    failures.push(error.message)
  } finally {
    spawnSync('docker', ['rm', '-f', container], { stdio: 'ignore' })
  }
  try {
    const inspect = await run('docker', ['image', 'inspect', name], { stdio: 'pipe' })
    const history = await run('docker', ['history', '--no-trunc', name], { stdio: 'pipe' })
    await gitleaksOn(tarOf({ 'inspect.json': inspect, 'history.txt': history }), 'configuration and history')
    console.log('The secrets scan found nothing in the configuration, labels, environment and history.')
  } catch (error) {
    failures.push(error.message)
  }
  // (b) BuildDog's own layers: nothing of the build machine's, and nothing but the server and its Node.
  const own = checkImage(name, { platform: `linux/${arch}` })
  if (own.findings.length === 0) console.log(`BuildDog's own ${own.layers} layers hold nothing that they should not.`)
  else {
    for (const line of report(own.findings)) console.error(`  ${line}`)
    failures.push(`BuildDog's own layers hold ${own.findings.length} thing${own.findings.length === 1 ? '' : 's'} that they should not.`)
  }
  if (failures.length) throw new Error(failures.join('\n'))
}

function arg(name, fallback = null) {
  const at = process.argv.indexOf(name)
  return at > 0 && process.argv[at + 1] ? process.argv[at + 1] : fallback
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const command = process.argv[2]
  try {
    if (command === 'plan') {
      const plan = await planFor(arg('--server-dir', join(ROOT, 'out', 'wsl-server')), {
        expectVersion: arg('--expect-version'),
      })
      const tag = plan.image.tag.slice(plan.image.tag.lastIndexOf(':') + 1)
      const lines = {
        repository: plan.app.PUBLISHED_IMAGE_REPOSITORY,
        tag,
        published: plan.app.publishedImageName(plan.image),
        version: plan.version,
        recipe: plan.app.recipeDigest(plan.image),
      }
      for (const [key, value] of Object.entries(lines)) console.log(`${key}=${value}`)
    } else if (command === 'build') {
      const plan = await planFor(arg('--server-dir', join(ROOT, 'out', 'wsl-server')))
      await buildImage(plan, { arch: arg('--arch'), name: arg('--name') })
    } else if (command === 'scan') {
      await scanImage({ name: arg('--name'), arch: arg('--arch') })
      console.log(`${arg('--name')} may be published.`)
    } else {
      console.error('Usage: container-image.mjs plan | build | scan (see the comment at the top of the script).')
      process.exit(2)
    }
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error))
    process.exit(1)
  }
}
