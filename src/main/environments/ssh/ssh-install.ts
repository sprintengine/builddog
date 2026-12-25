import { randomBytes } from 'node:crypto'
import { createReadStream, readdirSync, readFileSync } from 'node:fs'
import { access, mkdir, readFile, rename, writeFile } from 'node:fs/promises'
import { join, relative, sep } from 'node:path'
import { promisify } from 'node:util'
import { createGunzip, gzip } from 'node:zlib'

import { NODE_RUNTIME_REL, serverTreeName } from '../../hosts/remote-install'
import { appPayloadDigest, buildTar } from '../../hosts/wsl-install'
import {
  ensureWslNodeArchive,
  remoteNodePackage,
  type NodeDownloadDeps,
  type RemoteNodeTarget,
} from '../../hosts/wsl-node-runtime'
import { copy } from '../../../shared/copy'

const gzipAsync = promisify(gzip)

// What an SSH machine is sent to install (phase 8 spec, 5.3): one archive,
// streamed over the session after `@@BUILDDOG_SEND`, holding the pinned
// Node binary when the remote has none, and this app's server tree when it
// has another version or none.
//
// The Node binary comes from the pinned archive, downloaded and checked on the
// desktop (with the app's own network stack, so the system proxy applies) and
// cut down to `bin/node`: npm and the headers are two hundred megabytes the
// server does not run (decision R28 puts the desktop's own npm in the bundle
// instead). The cut binary is kept beside the archive, so it is read once.

/** One entry's bytes out of a gzipped tar, streamed: only that entry is held in memory. */
export async function extractTarEntry(archivePath: string, wanted: string): Promise<Buffer> {
  const stream = createReadStream(archivePath).pipe(createGunzip())
  let pending: Buffer = Buffer.alloc(0)
  let longName: string | null = null
  let entry: { name: string; left: number; pad: number; type: string; parts: Buffer[] } | null = null
  for await (const chunk of stream as AsyncIterable<Buffer>) {
    pending = pending.length ? Buffer.concat([pending, chunk]) : chunk
    for (;;) {
      if (entry) {
        if (entry.left > 0) {
          if (pending.length === 0) break
          const take = Math.min(entry.left, pending.length)
          if (entry.type === 'L' || entry.type === 'x' || entry.name === wanted)
            entry.parts.push(pending.subarray(0, take))
          pending = pending.subarray(take)
          entry.left -= take
          if (entry.left > 0) break
        }
        if (pending.length < entry.pad) break
        pending = pending.subarray(entry.pad)
        const body = Buffer.concat(entry.parts)
        const done = entry
        entry = null
        if (done.type === 'L') longName = body.toString('utf8').replace(/\0+$/u, '')
        else if (done.type === 'x') {
          const path = /\d+ path=([^\n]*)\n/u.exec(body.toString('utf8'))
          if (path) longName = path[1]!
        } else if (done.name === wanted && (done.type === '0' || done.type === '\0')) {
          stream.destroy()
          return body
        }
        continue
      }
      if (pending.length < 512) break
      const header = pending.subarray(0, 512)
      pending = pending.subarray(512)
      if (header.every((byte) => byte === 0)) continue
      const field = (start: number, length: number) =>
        header
          .subarray(start, start + length)
          .toString('utf8')
          .replace(/\0.*$/su, '')
      const size = Number.parseInt(field(124, 12).trim() || '0', 8)
      const type = field(156, 1) || '0'
      const prefix = field(345, 155)
      const name = longName ?? (prefix ? `${prefix}/${field(0, 100)}` : field(0, 100))
      if (type !== 'L' && type !== 'x') longName = null
      entry = { name, left: size, pad: (512 - (size % 512)) % 512, type, parts: [] }
    }
  }
  throw new Error(copy.main.environments.ssh.sshInstall.theArchiveHasNo(wanted))
}

export type NodeBinary = { binary: Buffer; digest: string; target: RemoteNodeTarget }

/** The pinned Node binary for a remote target: downloaded and checked once, cut once, then read from disk. */
export async function ensureNodeBinary(
  target: RemoteNodeTarget,
  deps: NodeDownloadDeps & { cacheDir: string },
): Promise<NodeBinary> {
  const pkg = remoteNodePackage(target)
  const cut = join(deps.cacheDir, `${pkg.dirName}.node`)
  const marker = `${cut}.sha256`
  try {
    if ((await readFile(marker, 'utf8')).trim() === pkg.sha256)
      return { binary: await readFile(cut), digest: pkg.sha256, target }
  } catch {
    // Not cut yet.
  }
  const archive = await ensureWslNodeArchive(pkg, deps)
  const binary = await extractTarEntry(archive, `${pkg.dirName}/bin/node`)
  await mkdir(deps.cacheDir, { recursive: true })
  // A name of its own, as the archive's: two sessions that cut the binary at
  // once each write their own file, and the rename lands one whole file.
  const part = `${cut}.${randomBytes(4).toString('hex')}.part`
  await writeFile(part, binary, { mode: 0o600 })
  await rename(part, cut)
  await writeFile(marker, `${pkg.sha256}\n`)
  return { binary, digest: pkg.sha256, target }
}

// The tree's terminal module for each kind of machine that it has a build
// for (scripts/build-server.mjs): `pty/<target>/`, laid out as the npm package.
const PTY_DIR = 'pty'

/**
 * The server tree's digest, computed with WSL's payload digest. It names the
 * container image and marks an SSH install. The terminal modules are left
 * out, unlike in WSL's digest of its own payload: signing the Mac app rewrites
 * their macOS builds, and the app's copy of the tree must still name the image
 * that the release published from the unsigned one. A new version is a new
 * `server-<version>` folder, so it is installed whatever this says.
 */
export function serverTreeDigest(dir: string): string {
  return appPayloadDigest([{ dir, into: '', filter: (path) => !path.startsWith(`${PTY_DIR}/`) }])
}

export type InstallArchive = { tarGz: Buffer; bytes: number; unpackedBytes: number }

// The program the module starts each shell through on macOS, which has to run.
const PTY_HELPER = 'spawn-helper'

/** Whether the tree carries the terminal module for a kind of machine, so that its server can run terminals. */
export async function serverTreeCarriesPty(dir: string, target: RemoteNodeTarget): Promise<boolean> {
  return access(join(dir, ptyBuildPath(target))).then(
    () => true,
    () => false,
  )
}

/** Where the tree keeps a target's build, by its path inside the tree. */
function ptyBuildPath(target: RemoteNodeTarget): string {
  return `${PTY_DIR}/${target}/prebuilds/${target}/pty.node`
}

// The oldest glibc that the Linux builds of the terminal module load on: they
// are built on Ubuntu 24.04, and `forkpty` there is GLIBC_2.34's.
export const PTY_GLIBC_FLOOR = [2, 34] as const

/**
 * Why a machine's terminals can't open, for its notes, or null when they can:
 * the tree has no build of the terminal module for its kind of machine, or its
 * glibc is older than the Linux builds need. Either way its server still runs,
 * without terminals.
 */
export function terminalsNote(input: {
  label: string
  target: RemoteNodeTarget
  carried: boolean
  libc: string
}): string | null {
  if (!input.carried) return copy.main.environments.ssh.sshInstall.noTerminalsForThisKind(input.label)
  const glibc = /^glibc-(\d+)\.(\d+)/u.exec(input.libc)
  if (!glibc) return null
  const [major, minor] = [Number(glibc[1]), Number(glibc[2])]
  const [floorMajor, floorMinor] = PTY_GLIBC_FLOOR
  if (major > floorMajor || (major === floorMajor && minor >= floorMinor)) return null
  return copy.main.environments.ssh.sshInstall.noTerminalsOnThisGlibc(
    input.label,
    `${major}.${minor}`,
    PTY_GLIBC_FLOOR.join('.'),
  )
}

/**
 * The one archive a session streams: `runtime/node-<v>/bin/node` (0700) when
 * `node` is given, and `server-<version>/…` when `server` is. `extra` files
 * come first: a container image's build sends this archive as its context,
 * with its Dockerfile and the install's markers added (container-image.ts).
 *
 * The tree's terminal modules are not sent as they are. Given the machine's
 * `target`, its own goes in as `server-<version>/node_modules/node-pty/`,
 * where the server loads it from, and no other's goes at all. A target that
 * the tree has no build for is sent none, and its server runs without
 * terminals.
 */
export async function buildInstallArchive(input: {
  node: Buffer | null
  server: { dir: string; version: string; target?: RemoteNodeTarget } | null
  extra?: ReadonlyArray<{ path: string; data: Buffer; mode?: number }>
}): Promise<InstallArchive> {
  const files: Array<{ path: string; data: Buffer; mode?: number }> = [...(input.extra ?? [])]
  if (input.node) files.push({ path: `${NODE_RUNTIME_REL}/bin/node`, data: input.node, mode: 0o700 })
  if (input.server) {
    // The same walk and order as the WSL payload, under the tree's own name.
    const payloadFiles = collectTree(input.server.dir)
    const tree = serverTreeName(input.server.version)
    const target = input.server.target
    const own = target ? `${PTY_DIR}/${target}/` : null
    const carried = target ? payloadFiles.some((file) => file.path === ptyBuildPath(target)) : false
    for (const file of payloadFiles) {
      if (!file.path.startsWith(`${PTY_DIR}/`)) {
        files.push({ path: `${tree}/${file.path}`, data: file.data })
        continue
      }
      if (!carried || !own || !file.path.startsWith(own)) continue
      const helper = file.path.endsWith(`/${PTY_HELPER}`)
      files.push({
        path: `${tree}/node_modules/node-pty/${file.path.slice(own.length)}`,
        data: file.data,
        ...(helper ? { mode: 0o700 } : {}),
      })
    }
  }
  const tar = buildTar(files)
  const unpackedBytes = files.reduce((sum, file) => sum + file.data.length, 0)
  // Compressed on zlib's threads: a server tree and a Node binary take long enough to hold the app.
  const tarGz = await gzipAsync(tar, { level: 6 })
  return { tarGz, bytes: tarGz.length, unpackedBytes }
}

/** Every file of the tree, by its path inside it, sorted as `streamedAppPayload` sorts them. */
function collectTree(dir: string): Array<{ path: string; data: Buffer }> {
  const out: Array<{ path: string; data: Buffer }> = []
  const walk = (at: string) => {
    for (const entry of readdirSync(at, { withFileTypes: true })) {
      const path = join(at, entry.name)
      if (entry.isDirectory()) walk(path)
      else if (entry.isFile()) out.push({ path: relative(dir, path).split(sep).join('/'), data: readFileSync(path) })
    }
  }
  walk(dir)
  return out.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0))
}
