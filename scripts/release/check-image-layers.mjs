// Check that BuildDog's own layers of the published container image hold
// nothing that is private to the machine that built it.
//
// The image is public, like the repository, and the owner's condition for
// publishing it was that nothing sensitive or secret is in it. A secrets
// scanner reads the whole image (container-image.mjs scan). This check is the
// narrower half that a general scanner does not know about: the layers that
// BuildDog adds itself, the pinned Node and the server tree, which are the
// only part of the image made from this repository's build.
//
// What it refuses, in any file of those layers:
//
// - a path in somebody's home directory (`/Users/<name>/`, `/home/<name>/`,
//   `C:\Users\<name>\`), except the container's own user and the
//   placeholders that the repository uses;
// - the build machine itself: its home directory, the checkout's path, its
//   host name, and the runner's work folders on CI;
// - an email address, except the few addresses that are part of the code;
// - a tailnet name (`<name>.ts.net`), except the placeholders;
// - a private key or a token of a well-known kind.
//
// And, by name and place:
//
// - anything outside the server tree and its Node (`/opt/builddog`),
//   such as a file that the image's last step left in the home or in /tmp;
// - a `.env`, `.git`, `.npmrc` or `.netrc`, a source map, a key file, or a
//   file that a Mac or an editor leaves behind;
// - a whiteout, which would mean that a layer of ours deletes something.
//
// What it finds is printed with each match masked, because a CI log is as
// public as the image, and a leak should not be published a second time by the
// check that caught it.
//
//   node scripts/release/check-image-layers.mjs --dir out/wsl-server
//   node scripts/release/check-image-layers.mjs --image <image> [--platform linux/arm64]

import { execFileSync, spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { homedir, hostname, tmpdir, userInfo } from 'node:os'
import { dirname, join, relative, resolve, sep } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..')

/** Where the image keeps BuildDog's server and its Node (SERVER_BASE in container-image.ts). */
export const SERVER_BASE = 'opt/builddog'

/**
 * Home folders that may be named: the container's own user, the repository's
 * placeholders, Homebrew's own prefix on Linux (`/home/linuxbrew/.linuxbrew`,
 * which the server looks in for commands), `user`, which a library's
 * documentation uses as its example, and `runner`, the account of a hosted
 * build machine, whose path a library's own native build keeps (the terminal
 * module's macOS builds name `/Users/runner/work/…`). This release's own
 * build machine is still found by its folders (`buildMachineValues`).
 */
const HOME_NAMES_ALLOWED = new Set(['node', 'dev', 'me', 'linuxbrew', 'user', 'runner'])

/**
 * Addresses that are part of the code rather than anybody's own: the host
 * that git's SSH remotes name, and the documentation domains. Each is matched
 * exactly, or by its domain when it starts with `@`.
 */
const EMAILS_ALLOWED = ['git@github.com', 'noreply@github.com', '@example.com', '@example.org', '@example.net']
/** A file of the licence notices of bundled libraries, as a bundler writes it. */
const LICENCE_NOTICES = /\.licenses\.txt$/u
/** The tailnet names that the repository uses as placeholders. */
const TAILNETS_ALLOWED = new Set(['tail1234.ts.net', 'example.ts.net'])

/** File names that never belong in the image, wherever they are. */
const NAMES_REFUSED = [
  /^\.env(\..*)?$/u,
  /^\.git$/u,
  /^\.npmrc$/u,
  /^\.yarnrc(\.yml)?$/u,
  /^\.netrc$/u,
  /^\.ssh$/u,
  /^\.aws$/u,
  /^\.docker$/u,
  /^\.gitconfig$/u,
  /^\.(bash|zsh)_history$/u,
  /^\.DS_Store$/u,
  /^id_(rsa|dsa|ecdsa|ed25519)(\.pub)?$/u,
  /\.(pem|key|p12|pfx|keystore)$/u,
  /\.map$/u,
  /\.swp$/u,
  /^\.wh\./u,
]

/** What each content rule looks for. Each pattern is global, so every match in a file is reported. */
const PATTERNS = {
  'home path': /(?:\/Users|\/home)\/([A-Za-z0-9._-]+)\/|[A-Za-z]:\\\\?Users\\\\?([A-Za-z0-9._ -]+?)\\/gu,
  email: /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}\b/gu,
  'tailnet name': /\b[a-z0-9-]+(?:\.[a-z0-9-]+)*\.ts\.net\b/gu,
  'private key': /-----BEGIN (?:[A-Z0-9]+ )*PRIVATE KEY(?: BLOCK)?-----/gu,
  token: new RegExp(
    [
      'gh[pousr]_[A-Za-z0-9]{36,}',
      'github_pat_[A-Za-z0-9_]{50,}',
      'glpat-[A-Za-z0-9_-]{20,}',
      'xox[abprs]-[A-Za-z0-9-]{10,}',
      'AKIA[0-9A-Z]{16}',
      'AIza[0-9A-Za-z_-]{35}',
      'sk-ant-[A-Za-z0-9_-]{20,}',
      'sk-(?:proj-)?[A-Za-z0-9]{40,}',
      'npm_[A-Za-z0-9]{36}',
    ].join('|'),
    'gu',
  ),
}

/**
 * The build machine's own names, which must not reach the image: its home,
 * the checkout's path, its host name, and on CI the runner's work folders.
 */
export function buildMachineValues(env = process.env) {
  const values = new Set()
  const add = (value, rule) => {
    const text = typeof value === 'string' ? value.trim() : ''
    if (text.length >= 4 && text !== '/' && !/^localhost$/iu.test(text)) values.add(`${rule}\u0000${text}`)
  }
  add(homedir(), 'build machine home')
  add(ROOT, 'build machine checkout')
  add(process.cwd(), 'build machine checkout')
  add(hostname().replace(/\.local$/u, ''), 'build machine name')
  for (const name of ['GITHUB_WORKSPACE', 'RUNNER_TEMP', 'RUNNER_TOOL_CACHE', 'RUNNER_WORKSPACE', 'HOME', 'USERPROFILE'])
    add(env[name], 'build machine folder')
  try {
    const user = userInfo().username
    if (user && !HOME_NAMES_ALLOWED.has(user)) {
      add(`/Users/${user}`, 'build machine home')
      add(`/home/${user}`, 'build machine home')
    }
  } catch {
    // No user to name (a container without one): nothing to add.
  }
  return [...values].map((each) => {
    const [rule, text] = each.split('\u0000')
    return { rule, text }
  })
}

/** A match, masked for a public log: its first three characters and its length. */
export function mask(text) {
  return `${text.slice(0, 3)}… (${text.length} characters)`
}

function emailAllowed(address) {
  const lower = address.toLowerCase()
  return EMAILS_ALLOWED.some((allowed) => (allowed.startsWith('@') ? lower.endsWith(allowed) : lower === allowed))
}

/**
 * What one file's text holds that may not be published: each finding names
 * its rule, the line and the match (unmasked: the caller masks it to print).
 */
export function checkText(text, machine = []) {
  const findings = []
  const lineOf = (index) => text.slice(0, index).split('\n').length
  for (const [rule, pattern] of Object.entries(PATTERNS)) {
    pattern.lastIndex = 0
    for (const match of text.matchAll(pattern)) {
      const found = match[0]
      if (rule === 'home path' && HOME_NAMES_ALLOWED.has(match[1] ?? match[2] ?? '')) continue
      if (rule === 'email' && emailAllowed(found)) continue
      if (rule === 'tailnet name' && TAILNETS_ALLOWED.has(found)) continue
      findings.push({ rule, line: lineOf(match.index), match: found })
    }
  }
  for (const { rule, text: value } of machine) {
    const at = text.indexOf(value)
    if (at >= 0) findings.push({ rule, line: lineOf(at), match: value })
  }
  return findings
}

/** Every entry under a folder, by its path from there (with `/`), its symbolic links unfollowed. */
function walk(dir) {
  const out = []
  const visit = (at) => {
    for (const entry of readdirSync(at, { withFileTypes: true })) {
      const path = join(at, entry.name)
      const rel = relative(dir, path).split(sep).join('/')
      if (entry.isDirectory()) {
        out.push({ path: rel, kind: 'dir' })
        visit(path)
      } else out.push({ path: rel, kind: entry.isSymbolicLink() ? 'link' : 'file' })
    }
  }
  visit(dir)
  return out
}

/**
 * Check a folder's files. `within`, when it is given, is the list of path
 * prefixes that the files may be under (an image's own layers, unpacked);
 * `skipContent` names the files whose content is not read (the pinned Node,
 * which is checked against its published digest when it is downloaded).
 */
export function checkTree(dir, { within = null, skipContent = () => false, machine = buildMachineValues() } = {}) {
  const findings = []
  for (const entry of walk(dir)) {
    const name = entry.path.split('/').pop()
    if (NAMES_REFUSED.some((pattern) => pattern.test(name)))
      findings.push({ file: entry.path, rule: 'file that does not belong', match: name })
    const inside = (prefix) => entry.path === prefix || entry.path.startsWith(`${prefix}/`)
    // A folder on the way to one of them (`opt`, `opt/builddog`) is allowed, and nothing else is.
    const above = (prefix) => entry.kind === 'dir' && prefix.startsWith(`${entry.path}/`)
    if (within && !within.some((prefix) => inside(prefix) || above(prefix)))
      findings.push({ file: entry.path, rule: 'outside the server and its Node', match: entry.path })
    if (entry.kind !== 'file' || skipContent(entry.path)) continue
    const data = readFileSync(join(dir, entry.path))
    // Binary files are read as Latin-1, so a string inside one is still found.
    const text = data.includes(0) ? data.toString('latin1') : data.toString('utf8')
    for (const finding of checkText(text, machine)) {
      // A licence notice names the authors of the libraries that the server
      // bundles, often with an address, and the licences require it to ship.
      if (finding.rule === 'email' && LICENCE_NOTICES.test(name)) continue
      findings.push({ file: entry.path, ...finding })
    }
  }
  return findings
}

/** The pinned Node binary inside the image's server folder. */
const isNodeBinary = (path) => new RegExp(`^${SERVER_BASE}/runtime/node-v[0-9.]+/bin/node$`, 'u').test(path)

/** The history steps of an image that come after its base: the ones after its `CMD ["sleep", "infinity"]`. */
export function ownSteps(history) {
  const last = history.findLastIndex((step) => /CMD \["sleep",? ?"infinity"\]/u.test(step.created_by ?? ''))
  if (last < 0) throw new Error('The image has no CMD ["sleep", "infinity"], so its own layers cannot be told apart.')
  const steps = history.slice(last + 1)
  if (!steps.some((step) => /COPY/u.test(step.created_by ?? '')))
    throw new Error('The image has no COPY after its CMD, so it does not carry BuildDog\u2019s server.')
  return steps
}

/**
 * Unpack an image's own layers (the server's, after its base) into `into`:
 * `docker save`, then each of the last layers that those steps made.
 */
export function unpackOwnLayers(image, into, { platform = null } = {}) {
  const saved = join(into, 'saved')
  mkdirSync(saved, { recursive: true })
  const archive = join(into, 'image.tar')
  execFileSync('docker', ['image', 'save', ...(platform ? ['--platform', platform] : []), '-o', archive, image], {
    stdio: ['ignore', 'ignore', 'inherit'],
  })
  execFileSync('tar', ['-xf', archive, '-C', saved])
  const [manifest] = JSON.parse(readFileSync(join(saved, 'manifest.json'), 'utf8'))
  const config = JSON.parse(readFileSync(join(saved, manifest.Config), 'utf8'))
  const steps = ownSteps(config.history ?? [])
  const count = steps.filter((step) => !step.empty_layer).length
  const layers = manifest.Layers.slice(manifest.Layers.length - count)
  const rootfs = join(into, 'own')
  mkdirSync(rootfs, { recursive: true })
  for (const layer of layers) execFileSync('tar', ['-xf', join(saved, layer), '-C', rootfs])
  return { rootfs, layers: layers.length }
}

/** Check an image's own layers: every finding, and how many layers were read. */
export function checkImage(image, { platform = null, machine = buildMachineValues() } = {}) {
  const work = mkdtempSync(join(tmpdir(), 'image-layers-'))
  try {
    const { rootfs, layers } = unpackOwnLayers(image, work, { platform })
    // The folders above the server are part of the path to it; the files must be inside it.
    const within = [`${SERVER_BASE}/runtime`, ...serverTrees(rootfs)]
    return { layers, findings: checkTree(rootfs, { within, skipContent: isNodeBinary, machine }) }
  } finally {
    rmSync(work, { recursive: true, force: true })
  }
}

function serverTrees(rootfs) {
  try {
    return readdirSync(join(rootfs, SERVER_BASE))
      .filter((name) => /^server-[A-Za-z0-9.+-]+$/u.test(name))
      .map((name) => `${SERVER_BASE}/${name}`)
  } catch {
    return []
  }
}

/** The findings as lines for a log, each match masked. */
export function report(findings) {
  return findings.map(
    (each) => `${each.file}${each.line ? `:${each.line}` : ''}: ${each.rule}: ${mask(each.match)}`,
  )
}

function arg(name) {
  const at = process.argv.indexOf(name)
  return at > 0 ? process.argv[at + 1] : null
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const dir = arg('--dir')
  const image = arg('--image')
  if (!dir === !image) {
    console.error('Usage: check-image-layers.mjs --dir <folder> | --image <image> [--platform linux/<arch>]')
    process.exit(2)
  }
  let findings
  if (dir) {
    findings = checkTree(resolve(dir))
    console.log(`Read ${resolve(dir)}.`)
  } else {
    if (spawnSync('docker', ['version'], { stdio: 'ignore' }).status !== 0) {
      console.error('Docker does not answer, so the image cannot be read.')
      process.exit(2)
    }
    const checked = checkImage(image, { platform: arg('--platform') })
    findings = checked.findings
    console.log(`Read ${checked.layers} of BuildDog's own layers in ${image}.`)
  }
  if (findings.length === 0) {
    console.log('Nothing private to the build machine, and nothing outside the server and its Node.')
  } else {
    console.error(`${findings.length} finding${findings.length === 1 ? '' : 's'}:`)
    for (const line of report(findings)) console.error(`  ${line}`)
    process.exit(1)
  }
}
