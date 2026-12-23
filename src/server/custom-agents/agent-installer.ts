// Installing an agent of the public registry. Each version has a folder of its
// own, `<data>/acp-agents/<agent>/<version>`. A build is put together in a
// folder beside those and renamed into place once it is whole.
//
// A binary is taken only with the SHA-256 that the registry gives for it. An
// npm package is taken at its exact version, and none of its install scripts
// run. Neither says that a program is safe, only that it is the one that was
// published.

import { createHash } from 'node:crypto'
import { createWriteStream } from 'node:fs'
import {
  chmod,
  lstat,
  mkdir,
  mkdtemp,
  open,
  readdir,
  readFile,
  realpath,
  rename,
  rm,
  stat,
  writeFile,
} from 'node:fs/promises'
import { basename, dirname, join, sep } from 'node:path'
import { Readable } from 'node:stream'
import { pipeline } from 'node:stream/promises'

import { bundledNpmCliPath, currentRuntimeEnv, managedNodeBinary } from '../../main/managed-runtime'
import { runSpawnDescriptor, type RunOutcome, type SpawnDescriptor } from '../../main/process-run'
import { acpEnvironment } from '../../main/providers/acp-conversation-provider'
import { cliSpawnTarget } from '../../main/providers/cli-child-process'
import { copy } from '../../shared/copy'
import { isRecord } from '../../shared/records'
import { unreachable } from '../extensions/catalogue/catalogue-fetch'
import { staysInside, type RegistryBuild } from './agent-registry'

const INSTALLS_FOLDER = 'acp-agents'
const MAX_DOWNLOAD_BYTES = 1024 * 1024 * 1024
/** A download that sends nothing for this long is given up. */
const SILENT_MS = 60_000
const UNPACK_TIMEOUT_MS = 5 * 60_000
const NPM_TIMEOUT_MS = 15 * 60_000

const words = copy.server.customAgents.install

/** A build that is whole and not in its place yet. */
export type StagedAgent = { folder: string; program: string }

export type AgentInstaller = {
  /** Fetches and unpacks a build. Throws, in words, when it cannot be had or checked. */
  stage(build: RegistryBuild): Promise<StagedAgent>
  /** Puts a staged build in its version's folder, and answers its program's full path. */
  place(staged: StagedAgent, agentId: string, version: string): Promise<string>
  /** Throws a staged build away. One that was placed has nothing left to throw away. */
  discard(staged: StagedAgent): Promise<void>
  /**
   * Deletes what no agent uses: the folders of agents that are not in `kept`,
   * and every version but the kept one. An agent that is `running` keeps them
   * all, since a chat may still be on an earlier one.
   */
  sweep(kept: ReadonlyMap<string, { version: string; running: boolean }>): Promise<void>
}

export type AgentInstallerDeps = {
  dataDir: string
  fetch?: typeof fetch
  run?: (descriptor: SpawnDescriptor, env?: NodeJS.ProcessEnv) => Promise<RunOutcome>
}

const lastLines = (text: string): string => text.trim().split('\n').slice(-3).join(' ').trim()

async function download(fetcher: typeof fetch, url: string, to: string): Promise<string> {
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(new Error(words.downloadStalled)), SILENT_MS)
  const { signal } = controller
  try {
    const response = await fetcher(url, { credentials: 'omit', cache: 'no-store', signal }).catch((error: unknown) => {
      throw signal.aborted ? signal.reason : unreachable(new URL(url).host, error)
    })
    if (!response.ok || !response.body) throw new Error(words.downloadAnswered(response.status))
    const hash = createHash('sha256')
    let size = 0
    await pipeline(
      Readable.fromWeb(response.body as Parameters<typeof Readable.fromWeb>[0]),
      async function* (chunks: AsyncIterable<Buffer>) {
        for await (const chunk of chunks) {
          timer.refresh()
          size += chunk.length
          if (size > MAX_DOWNLOAD_BYTES) throw new Error(words.downloadIsTooLarge)
          hash.update(chunk)
          yield chunk
        }
      },
      createWriteStream(to),
    ).catch((error: unknown) => {
      throw signal.aborted ? signal.reason : error
    })
    return hash.digest('hex')
  } finally {
    clearTimeout(timer)
  }
}

/** What a download is, by its first bytes: its address does not always say. */
async function archiveKind(path: string): Promise<'tar' | 'zip' | 'program'> {
  const file = await open(path)
  try {
    const { buffer } = await file.read(Buffer.alloc(4), 0, 4, 0)
    if (buffer.toString('latin1') === 'PK\x03\x04') return 'zip'
    const packed = (buffer[0] === 0x1f && buffer[1] === 0x8b) || buffer.toString('latin1', 0, 3) === 'BZh'
    return packed ? 'tar' : 'program'
  } finally {
    await file.close()
  }
}

/** Refuses what was unpacked when a link in it leads out of it, or when it has something that is not a file. */
async function checkUnpacked(folder: string): Promise<void> {
  const root = await realpath(folder)
  const linked = new Map<number, number>()
  for (const entry of await readdir(folder, { recursive: true, withFileTypes: true })) {
    const path = join(entry.parentPath, entry.name)
    if (entry.isSymbolicLink()) {
      const target = await realpath(path).catch(() => '')
      if (!target.startsWith(root + sep)) throw new Error(words.archiveIsUnsafe)
    } else if (entry.isFile()) {
      const { ino, nlink } = await lstat(path)
      // A file with more names than the folder has of it is also a file somewhere else.
      if (nlink > 1) linked.set(ino, (linked.get(ino) ?? nlink) - 1)
    } else if (!entry.isDirectory()) throw new Error(words.archiveIsUnsafe)
  }
  if ([...linked.values()].some((left) => left > 0)) throw new Error(words.archiveIsUnsafe)
}

/**
 * The file that a package runs as, chosen as `npx` chooses it. It is read from
 * the package and not from npm's `.bin` folder: npm 10 makes no link there for
 * a package with an install script when it runs none, and two packages can want
 * the same name there.
 */
function packageProgram(name: string, manifest: unknown): string | null {
  const bin = isRecord(manifest) ? manifest.bin : null
  const programs: Record<string, unknown> = isRecord(bin) ? bin : { [basename(name)]: bin }
  const different = new Set(Object.values(programs))
  const chosen = programs[basename(name)] ?? (different.size === 1 ? [...different][0] : null)
  return typeof chosen === 'string' && staysInside(chosen) ? chosen.replace(/^\.\//, '') : null
}

/** Windows cannot start a script, so it gets a launcher like the one that npm writes (cli-child-process.ts reads it). */
const windowsLauncher = (script: string): string =>
  // not-copy: a batch file.
  ['@ECHO off', 'SETLOCAL', 'SET "dp0=%~dp0"', 'SET "_prog=node"', `"%_prog%"  "%dp0%\\${script}" %*`, ''].join('\r\n')

export function createAgentInstaller(deps: AgentInstallerDeps): AgentInstaller {
  const root = join(deps.dataDir, INSTALLS_FOLDER)
  const staging = new Set<string>()
  const run = async (descriptor: SpawnDescriptor, timeoutMs: number, env?: NodeJS.ProcessEnv): Promise<string> => {
    const outcome = await (deps.run?.(descriptor, env) ??
      runSpawnDescriptor(descriptor, { ...(env ? { env } : {}), timeoutMs }))
    if (outcome.code !== 0 || outcome.timedOut)
      throw new Error(words.stepFailed(lastLines(outcome.stderr) || lastLines(outcome.stdout)))
    return outcome.stdout
  }

  async function stageBinary(
    build: Extract<RegistryBuild, { kind: 'binary' }>,
    work: string,
    files: string,
  ): Promise<string> {
    const archive = join(work, 'download')
    if ((await download(deps.fetch ?? fetch, build.archive, archive)) !== build.sha256)
      throw new Error(words.hashIsDifferent)
    const kind = await archiveKind(archive)
    if (kind === 'program') {
      await mkdir(dirname(join(files, build.program)), { recursive: true })
      await rename(archive, join(files, build.program))
    } else {
      // The tar of macOS and Windows reads a zip as well. The one of Linux does not.
      const unzip = kind === 'zip' && process.platform === 'linux'
      const listed = await run(
        unzip ? { file: 'unzip', args: ['-Z1', archive] } : { file: 'tar', args: ['-tf', archive] },
        UNPACK_TIMEOUT_MS,
      )
      if (!listed.split(/\r?\n/).every(staysInside)) throw new Error(words.archiveIsUnsafe)
      await run(
        unzip
          ? { file: 'unzip', args: ['-q', archive, '-d', files] }
          : { file: 'tar', args: ['-xf', archive, '-C', files] },
        UNPACK_TIMEOUT_MS,
      )
      await checkUnpacked(files)
    }
    return build.program
  }

  async function stagePackage(build: Extract<RegistryBuild, { kind: 'npm' }>, files: string): Promise<string> {
    const runtime = currentRuntimeEnv()
    const bundled = bundledNpmCliPath(runtime)
    // not-copy-block: npm's own options.
    const args = ['install', '--prefix', files, '--ignore-scripts', '--no-audit', '--no-fund']
    args.push('--no-update-notifier', '--save-exact', `${build.name}@${build.version}`)
    const env = await acpEnvironment()
    if (bundled) {
      // npm looks for `node` for itself, and this computer may have none but the one that runs it.
      if (runtime.execPathIsElectron) env.ELECTRON_RUN_AS_NODE = '1'
      await run({ file: managedNodeBinary(runtime), args: [bundled, ...args] }, NPM_TIMEOUT_MS, env)
    } else await run(cliSpawnTarget('npm', args, { env }), NPM_TIMEOUT_MS, env)
    const manifest: unknown = JSON.parse(
      await readFile(join(files, 'node_modules', build.name, 'package.json'), 'utf8'),
    )
    const program = packageProgram(build.name, manifest)
    if (!program) throw new Error(words.packageHasNoProgram(build.name))
    const path = `node_modules/${build.name}/${program}`
    if (process.platform !== 'win32' || path.endsWith('.exe')) return path
    await writeFile(join(files, 'agent.cmd'), windowsLauncher(path.replaceAll('/', '\\')))
    return 'agent.cmd'
  }

  const discard = async ({ folder }: StagedAgent): Promise<void> => {
    await rm(folder, { recursive: true, force: true }).catch(() => undefined)
    staging.delete(basename(folder))
  }

  return {
    async stage(build) {
      await mkdir(root, { recursive: true, mode: 0o700 })
      const folder = await mkdtemp(join(root, '.new-'))
      staging.add(basename(folder))
      const staged = { folder, program: '' }
      try {
        const files = join(folder, 'files')
        await mkdir(files)
        staged.program =
          build.kind === 'binary' ? await stageBinary(build, folder, files) : await stagePackage(build, files)
        const path = join(files, staged.program)
        if (!(await stat(path).catch(() => null))?.isFile()) throw new Error(words.programIsMissing(staged.program))
        await chmod(path, 0o755)
        return staged
      } catch (error) {
        await discard(staged)
        throw error
      }
    },
    async place(staged, agentId, version) {
      const folder = join(root, agentId, version)
      await mkdir(dirname(folder), { recursive: true })
      // What an earlier try left there, which no agent was saved with.
      await rm(folder, { recursive: true, force: true })
      await rename(join(staged.folder, 'files'), folder)
      return join(folder, staged.program)
    },
    discard,
    async sweep(kept) {
      const names = async (folder: string) => readdir(folder).catch(() => [])
      const remove = (path: string) => rm(path, { recursive: true, force: true }).catch(() => undefined)
      for (const name of await names(root)) {
        const agent = kept.get(name)
        if (staging.has(name) || agent?.running) continue
        if (!agent) await remove(join(root, name))
        else
          for (const version of await names(join(root, name)))
            if (version !== agent.version) await remove(join(root, name, version))
      }
    },
  }
}
