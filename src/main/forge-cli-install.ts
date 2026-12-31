import { createHash } from 'node:crypto'
import { chmod, copyFile, mkdir, mkdtemp, readdir, rename, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import type { VersionControlForgeId, VersionControlInstallResult } from '../../packages/studio-protocol/src/public'
import { installsRefusal } from '../server/policy/installs-policy'
import { copy } from '../shared/copy'
import { resolveWindowsProgramOnPath } from './command-on-path'
import { forgetSharedGhLocation } from './github/gh'
import {
  findExecutable,
  searchDirectories,
  sharedLoginShellPath,
  USER_BIN_DIRECTORY_FALLBACKS,
} from './login-shell-path'
import { lastLines } from './last-lines'
import { ensureManagedRuntimeShims, managedToolBinDir } from './managed-runtime'
import { runSpawnDescriptor, type RunOutcome } from './process-run'

// Installing a forge's own command-line tool for first-run setup's clone step.
//
// With Homebrew on the machine, Homebrew installs it, as the person would in a
// terminal. Without Homebrew, only GitHub's `gh` is installed for them: its
// latest release for this computer is downloaded from GitHub, checked against
// the checksums that GitHub publishes beside it, and put in the app's own tool
// folder, which every probe, terminal and agent has on its PATH. A tool that
// cannot be installed that way answers `manual`, and the client shows the
// command and the tool's own page.

const BREW_TIMEOUT_MS = 15 * 60_000
const DOWNLOAD_TIMEOUT_MS = 5 * 60_000
const UNPACK_TIMEOUT_MS = 2 * 60_000
const GH_LATEST_RELEASE = 'https://api.github.com/repos/cli/cli/releases/latest'

// not-copy-block: Homebrew's formula names and the environment that keeps it from asking or hinting.
const FORMULA: Record<VersionControlForgeId, string> = { gh: 'gh', glab: 'glab', tea: 'tea' }
const BREW_ENV = { NONINTERACTIVE: '1', HOMEBREW_NO_ENV_HINTS: '1', HOMEBREW_NO_AUTO_UPDATE: '1' }

export type ForgeInstallDeps = {
  platform: NodeJS.Platform
  arch: string
  /** Where Homebrew's `brew` is, or null. */
  findBrew(): Promise<string | null>
  run(file: string, args: string[], options: { env: NodeJS.ProcessEnv; timeoutMs: number }): Promise<RunOutcome>
  /** The app's own tool folder, or null when this copy of the app has none. */
  toolDir(): string | null
  fetch: typeof fetch
}

/** The last lines that a tool wrote, for a failure said in words. */
export async function installForgeCli(
  forge: VersionControlForgeId,
  deps: ForgeInstallDeps,
): Promise<VersionControlInstallResult> {
  const refused = installsRefusal()
  if (refused) return { ok: false, reason: 'failed', message: refused }
  const brew = await deps.findBrew()
  const result = brew
    ? await installWithHomebrew(brew, forge, deps)
    : forge === 'gh'
      ? await installGhRelease(deps)
      : ({ ok: false, reason: 'manual', message: copy.setup.clone.service.noHomebrew } as const)
  // Looked for again on its next use, now that it is somewhere.
  if (result.ok) forgetSharedGhLocation()
  return result
}

async function installWithHomebrew(
  brew: string,
  forge: VersionControlForgeId,
  deps: ForgeInstallDeps,
): Promise<VersionControlInstallResult> {
  const outcome = await deps.run(brew, ['install', FORMULA[forge]], {
    env: { ...process.env, ...BREW_ENV },
    timeoutMs: BREW_TIMEOUT_MS,
  })
  if (outcome.timedOut) return { ok: false, reason: 'failed', message: copy.setup.clone.service.homebrewTimedOut }
  if (outcome.code !== 0)
    return {
      ok: false,
      reason: 'failed',
      message: copy.setup.clone.service.homebrewFailed(lastLines(outcome.stderr) || lastLines(outcome.stdout)),
    }
  return { ok: true }
}

/** The release asset that holds `gh` for this computer, or null when GitHub publishes none that can be unpacked here. */
export function ghReleaseAssetName(platform: NodeJS.Platform, arch: string, version: string): string | null {
  const cpu = arch === 'arm64' ? 'arm64' : arch === 'x64' ? 'amd64' : null
  if (!cpu) return null
  if (platform === 'darwin') return `gh_${version}_macOS_${cpu}.zip`
  if (platform === 'linux') return `gh_${version}_linux_${cpu}.tar.gz`
  return null
}

/** The SHA-256 that a checksums file gives `assetName`, in lower case, or null. */
export function checksumFor(checksums: string, assetName: string): string | null {
  for (const line of checksums.split('\n')) {
    const match = /^([0-9a-fA-F]{64})\s+\*?(\S+)\s*$/u.exec(line.trim())
    if (match && match[2] === assetName) return match[1].toLowerCase()
  }
  return null
}

/** Only GitHub's own release downloads are fetched. */
export function isGitHubReleaseUrl(value: unknown): value is string {
  if (typeof value !== 'string') return false
  try {
    const url = new URL(value)
    return url.protocol === 'https:' && url.hostname === 'github.com' && url.pathname.startsWith('/cli/cli/releases/')
  } catch {
    return false
  }
}

type ReleaseAsset = { name: string; url: string }

async function latestGhRelease(deps: ForgeInstallDeps): Promise<{ version: string; assets: ReleaseAsset[] }> {
  const response = await deps.fetch(GH_LATEST_RELEASE, {
    // not-copy: Request headers, which GitHub reads.
    headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'builddog-setup' },
    signal: AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS),
  })
  if (!response.ok) throw new Error(copy.setup.clone.service.httpStatus(response.status))
  const body = (await response.json()) as { tag_name?: unknown; assets?: unknown }
  const version = typeof body.tag_name === 'string' ? body.tag_name.replace(/^v/u, '') : ''
  if (!/^\d+\.\d+\.\d+$/u.test(version)) throw new Error(copy.setup.clone.service.unexpectedRelease)
  const assets = (Array.isArray(body.assets) ? body.assets : []).flatMap((asset: unknown): ReleaseAsset[] => {
    const { name, browser_download_url: url } = (asset ?? {}) as { name?: unknown; browser_download_url?: unknown }
    return typeof name === 'string' && isGitHubReleaseUrl(url) ? [{ name, url }] : []
  })
  return { version, assets }
}

async function download(deps: ForgeInstallDeps, url: string): Promise<Buffer> {
  const response = await deps.fetch(url, { signal: AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS) })
  if (!response.ok) throw new Error(copy.setup.clone.service.httpStatus(response.status))
  return Buffer.from(await response.arrayBuffer())
}

/** The `gh` binary inside an unpacked release: `<release>/bin/gh`. */
async function findGhBinary(dir: string): Promise<string | null> {
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue
    const candidate = join(dir, entry.name, 'bin')
    const names = await readdir(candidate).catch(() => [] as string[])
    if (names.includes('gh')) return join(candidate, 'gh')
  }
  return null
}

async function installGhRelease(deps: ForgeInstallDeps): Promise<VersionControlInstallResult> {
  const service = copy.setup.clone.service
  const toolDir = deps.toolDir()
  if (!toolDir) return { ok: false, reason: 'manual', message: service.noToolFolder }
  let release: { version: string; assets: ReleaseAsset[] }
  try {
    release = await latestGhRelease(deps)
  } catch (error) {
    return { ok: false, reason: 'failed', message: service.couldNotReachGitHub((error as Error).message) }
  }
  const archiveName = ghReleaseAssetName(deps.platform, deps.arch, release.version)
  const archive = release.assets.find((asset) => asset.name === archiveName)
  const sums = release.assets.find((asset) => asset.name === `gh_${release.version}_checksums.txt`)
  if (!archiveName || !archive || !sums)
    return { ok: false, reason: 'manual', message: service.noReleaseForThisComputer }

  let bytes: Buffer
  let expected: string | null
  try {
    const [archiveBytes, sumsBytes] = await Promise.all([download(deps, archive.url), download(deps, sums.url)])
    bytes = archiveBytes
    expected = checksumFor(sumsBytes.toString('utf8'), archiveName)
  } catch (error) {
    return { ok: false, reason: 'failed', message: service.couldNotReachGitHub((error as Error).message) }
  }
  if (!expected || createHash('sha256').update(bytes).digest('hex') !== expected)
    return { ok: false, reason: 'failed', message: service.checksumMismatch }

  const work = await mkdtemp(join(tmpdir(), 'builddog-gh-'))
  try {
    const archivePath = join(work, archiveName)
    const unpacked = join(work, 'unpacked')
    await writeFile(archivePath, bytes)
    await mkdir(unpacked)
    // The system's tar reads both: a zip on macOS (bsdtar), a .tar.gz on Linux.
    const outcome = await deps.run('tar', ['-xf', archivePath, '-C', unpacked], {
      env: process.env,
      timeoutMs: UNPACK_TIMEOUT_MS,
    })
    const binary = outcome.code === 0 ? await findGhBinary(unpacked) : null
    if (!binary) return { ok: false, reason: 'failed', message: service.couldNotUnpack(lastLines(outcome.stderr)) }
    await mkdir(toolDir, { recursive: true })
    // Copied beside its final name and renamed over it, so a `gh` already
    // there is never left half written.
    const staged = join(toolDir, `.gh-${process.pid}`)
    await copyFile(binary, staged)
    await chmod(staged, 0o755)
    await rename(staged, join(toolDir, 'gh'))
    return { ok: true }
  } catch (error) {
    return { ok: false, reason: 'failed', message: service.couldNotUnpack((error as Error).message) }
  } finally {
    await rm(work, { recursive: true, force: true }).catch(() => undefined)
  }
}

/**
 * A command on the person's own PATH, where Homebrew puts it, or in the app's
 * own tool folder. The desktop's server is started from the app, which on
 * macOS does not inherit the PATH that the person's terminal has.
 */
export async function findPersonalTool(
  binary: string,
  platform: NodeJS.Platform = process.platform,
): Promise<string | null> {
  // Windows has no login shell to ask, and its programs end in `.exe`.
  if (platform === 'win32') return resolveWindowsProgramOnPath(binary)
  const loginPath = await sharedLoginShellPath()
    .resolve(process.env)
    .catch(() => null)
  const directories = searchDirectories(loginPath, process.env.PATH)
  for (const extra of [...(USER_BIN_DIRECTORY_FALLBACKS[platform] ?? []), managedToolBinDir(platform)])
    if (!directories.includes(extra)) directories.push(extra)
  return findExecutable(binary, directories)
}

/** The real machine: this process's platform, Homebrew, the system's tar and the app's tool folder. */
export function realForgeInstallDeps(): ForgeInstallDeps {
  return {
    platform: process.platform,
    arch: process.arch,
    findBrew: () => findPersonalTool('brew'),
    run: (file, args, options) =>
      runSpawnDescriptor({ file, args }, { env: options.env, timeoutMs: options.timeoutMs, timedOutCode: 124 }),
    // The tool folder is only offered where its PATH entry is in place.
    toolDir: () => ensureManagedRuntimeShims()?.prefixBinDir ?? null,
    fetch: (input, init) => fetch(input, init),
  }
}
