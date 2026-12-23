import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process'
import { EventEmitter } from 'node:events'
import { delimiter, dirname } from 'node:path'
import { PassThrough } from 'node:stream'

import { CONTAINER_LABEL, IMAGE_LABEL } from '../../../shared/containers'
import { copy } from '../../../shared/copy'
import { killProcessTree } from '../../process-tree-kill'
import { RECIPE_LABEL } from './container-image'
import {
  AGENT_IMAGES_ARGS,
  CONTAINER_HOME,
  CONTAINER_USER,
  checkImage,
  checkLoginsVolume,
  checkMirror,
  checkName,
  checkPublished,
  checkReposVolume,
  clearCacheLines,
  cloneLines,
  clonePath,
  dockerContextArgs,
  gitHubSignedInLines,
  homeVolumeName,
  installAgentArgs,
  installAgentLines,
  mirrorFetchArgs,
  mirrorFetchLines,
  parseDockerStatus,
  parseUnpushed,
  prepareChatLoginsLines,
  prepareLoginsLines,
  repoCacheLines,
  repoCacheMount,
  runContainerArgs,
  unpushedLines,
  volumeHelperArgs,
} from './container-scripts'
import { CHAT_LOGINS_VOLUME, LOGINS_ROOT } from './container-logins'
import { REPOS_ROOT } from './container-repos'
import { checkResidentsLogins, LOGINS_LABEL_TEMPLATE } from './residents-container'
import type { HostResult } from './docker-host'
import {
  AGENT_INSTALLING_LINE,
  lastLine,
  parseAgentInstall,
  parseClone,
  stepEnd,
  type DockerDriver,
  type ExecChannel,
  type StepEnd,
} from './docker-driver'

// Docker on Windows (docs/windows-containers-plan.md, section 4). Windows has
// no `sh`, so each host step is a few direct calls to `docker.exe`, each one
// with an argument array and never through a shell. A script that runs inside
// a container is still one argument, the same script that the shell
// implementation passes (container-scripts.ts), and each step returns what
// the shell implementation's parsers return, so that a caller cannot tell the
// two apart. Docker's words for the long commands (a container's run, the
// helpers, the volumes) come from the same functions that the scripts spell.
//
// The steps that carry extensions into a container whose server predates
// `extension-upload` are not here: a Windows place has no such container.

/** How `docker.exe` is run. */
export type DockerExe = {
  /** The full path of `docker.exe`, or how to find it each time; null when there is none. */
  file: string | (() => Promise<string | null>)
  /** Words put before Docker's own: a suite runs a stand-in with Node (`node stand-in.cjs …`). */
  prefix?: readonly string[]
  env?: NodeJS.ProcessEnv
  /** Opens Docker Desktop, for Start; a suite stands its own in. */
  openDockerDesktop?: () => Promise<void>
  /** How often Start asks whether Docker answers yet, in milliseconds. */
  pollMs?: number
}

/** One call of `docker.exe`: its exit code, null when its time ran out, and its output. */
type Call = { code: number | null; stdout: string; stderr: string }

/** What a step's call keeps of its output: its stdout as the step's (`keep`), and its stderr unless it is `quiet`. */
type CallOptions = { input?: Buffer | string; onLine?: (line: string) => void; keep?: boolean; quiet?: boolean }

/**
 * One step: its calls share one deadline, and it gathers what the step says
 * the way that a script's output gathers, so that the shell implementation's
 * parsers read it.
 */
class Step {
  private out = ''
  private err = ''
  timedOut = false

  constructor(
    private readonly deadline: number,
    private readonly call: (args: readonly string[], deadline: number, options: CallOptions) => Promise<Call>,
  ) {}

  async run(args: readonly string[], options: CallOptions = {}): Promise<Call> {
    const result = await this.call(args, this.deadline, options)
    if (result.code === null) this.timedOut = true
    if (options.keep) this.say(result.stdout.replace(/\r\n/gu, '\n').replace(/\n$/u, ''))
    if (!options.quiet) this.complain(result.stderr)
    return result
  }

  /** A line that the step prints, as a script would print it. */
  say(line: string): void {
    if (line) this.out = (this.out + line + '\n').slice(-1024 * 1024)
  }

  /** Words that the step puts on stderr, as a script would. */
  complain(text: string): void {
    this.err = (this.err + text).slice(-64 * 1024)
  }

  /** The step's output, as `runOnHost` gives a script's. */
  end(code: number | null): HostResult {
    return {
      code: this.timedOut ? null : code,
      stdout: this.out,
      stderr: this.timedOut ? copy.main.environments.container.dockerHost.timedOut(this.err) : this.err,
    }
  }
}

/** Output with its trailing line ends taken off, as a shell's `$(…)` gives it. */
function captured(text: string): string {
  return text.replace(/[\r\n]+$/u, '')
}

/** The last line of what a command said on both of its streams, as `2>&1 | tail -n 1` gives it. */
function lastSaid(call: Call): string {
  return captured([call.stdout, call.stderr].filter(Boolean).join('\n')).split('\n').pop() ?? ''
}

/** Docker's answer when a container is not there. Docker 29 says it in lower case. */
const NO_SUCH = /[Nn]o such (?:object|container)/u

/** An image id as `docker image ls -q` prints it. */
const IMAGE_ID = /^(?:sha256:)?[a-f0-9]{12,64}$/u

// not-copy: a Go template that Docker reads.
const LABEL_TEMPLATE = `{{index .Config.Labels "${CONTAINER_LABEL}"}}`

/** A call's whole process tree ended: `docker.exe` and what it started. */
function endTree(child: ChildProcessWithoutNullStreams): void {
  killProcessTree(child, { processGroup: true })
}

/**
 * The environment that `docker.exe` runs with: the app's, with the folder
 * that holds this `docker.exe` first on PATH, so that Docker finds the
 * helpers beside it (`docker-credential-desktop.exe`, `docker-buildx.exe`)
 * even when that folder is not on the PATH that the app was given.
 */
export function dockerEnv(base: NodeJS.ProcessEnv, file: string): NodeJS.ProcessEnv {
  const env = { ...base }
  // Windows spells it `Path` and matches either spelling, so only one is left.
  const keys = Object.keys(env).filter((key) => key.toLowerCase() === 'path')
  const path = keys.map((key) => env[key]).find(Boolean) ?? ''
  for (const key of keys) delete env[key]
  env['PATH'] = [dirname(file), path].filter(Boolean).join(delimiter)
  return env
}

/** Every step, with direct calls to `docker.exe`. */
export function windowsDocker(exe: DockerExe): DockerDriver {
  const prefix = exe.prefix ?? []
  const file = async (): Promise<string> => {
    const found = typeof exe.file === 'string' ? exe.file : await exe.file()
    if (!found) throw new Error(copy.main.environments.container.windowsDocker.dockerExeNotFound)
    return found
  }
  const spawnDocker = (path: string, args: readonly string[]): ChildProcessWithoutNullStreams =>
    spawn(path, [...prefix, ...args], {
      env: dockerEnv(exe.env ?? process.env, path),
      stdio: ['pipe', 'pipe', 'pipe'],
      windowsHide: true,
      // Its own process group off Windows (a suite's stand-in), so that a time limit ends what it started too.
      detached: process.platform !== 'win32',
    })

  const call = async (args: readonly string[], deadline: number, options: CallOptions): Promise<Call> => {
    const left = deadline - Date.now()
    if (left <= 0) return { code: null, stdout: '', stderr: '' }
    const path = await file()
    return new Promise((resolve, reject) => {
      const child = spawnDocker(path, args)
      let stdout = ''
      let stderr = ''
      let partial = ''
      let timedOut = false
      let settled = false
      const settle = (code: number | null) => {
        if (settled) return
        settled = true
        clearTimeout(timer)
        resolve({ code: timedOut ? null : code, stdout, stderr })
      }
      const timer = setTimeout(() => {
        timedOut = true
        // The whole tree: `docker build` on Docker Desktop runs `docker-buildx.exe`, which holds the same pipes.
        endTree(child)
        // A child that outlives the tree kill and holds the pipes still cannot hold the step past its deadline.
        setTimeout(() => settle(null), 2_000).unref()
      }, left)
      child.stdout.on('data', (chunk: Buffer) => {
        const text = chunk.toString('utf8')
        stdout = (stdout + text).slice(-1024 * 1024)
        if (!options.onLine) return
        const lines = (partial + text).split('\n')
        partial = (lines.pop() ?? '').slice(-64 * 1024)
        for (const line of lines) options.onLine(line.replace(/\r$/u, ''))
      })
      child.stderr.on('data', (chunk: Buffer) => {
        stderr = (stderr + chunk.toString('utf8')).slice(-64 * 1024)
      })
      child.once('error', (error) => {
        if (settled) return
        settled = true
        clearTimeout(timer)
        reject(error)
      })
      child.once('close', (code) => settle(code))
      child.stdin.on('error', () => undefined)
      if (options.input !== undefined) child.stdin.end(options.input)
      else child.stdin.end()
    })
  }
  const step = (timeoutMs: number) => new Step(Date.now() + timeoutMs, call)

  /**
   * A container's label, read as `stopContainerScript` reads it: `1` for
   * Studio's, or the reason that it could not be read, with whether that
   * reason is that there is no such container.
   */
  const labelOf = async (
    at: Step,
    context: string[],
    name: string,
  ): Promise<{ label: string } | { absent: boolean; said: string } | null> => {
    const inspected = await at.run([...context, 'inspect', '-f', LABEL_TEMPLATE, name], { quiet: true })
    if (inspected.code === null) return null
    const said = captured([inspected.stdout, inspected.stderr].filter(Boolean).join('\n'))
    if (inspected.code !== 0) return { absent: NO_SUCH.test(said), said }
    return { label: said }
  }

  /** The container's home volume goes with it, only when it carries Studio's label; one already gone is fine. */
  const removeHomeVolume = async (at: Step, context: string[], name: string): Promise<void> => {
    const home = homeVolumeName(name)
    // not-copy: a Go template that Docker reads.
    const template = `{{index .Labels "${CONTAINER_LABEL}"}}`
    const labelled = await at.run([...context, 'volume', 'inspect', '-f', template, home], { quiet: true })
    if (labelled.code === 0 && captured(labelled.stdout) === '1') await at.run([...context, 'volume', 'rm', home])
  }

  /**
   * A short-lived helper on one volume, from any image that BuildDog built on
   * the host, as `cacheHelper` makes it: `none` when there is no such volume,
   * `no-image` when there is no image, else its own output.
   */
  const volumeHelper = async (
    at: Step,
    context: string[],
    input: { volume: string; mount: string; lines: string },
  ): Promise<'none' | 'no-image' | number | null> => {
    const inspected = await at.run([...context, 'volume', 'inspect', input.volume], { quiet: true })
    if (inspected.code === null) return null
    if (inspected.code !== 0) return 'none'
    const listed = await at.run([...context, ...AGENT_IMAGES_ARGS])
    if (listed.code === null) return null
    const image = listed.stdout.split(/\s+/u).find(Boolean)
    if (!image || !IMAGE_ID.test(image)) return 'no-image'
    const ran = await at.run([...context, ...volumeHelperArgs(input.mount, image), 'sh', '-c', input.lines], {
      keep: true,
    })
    return ran.code
  }

  return {
    async status(input, options) {
      const at = step(options.timeoutMs)
      const asked = await at.run(['version', '--format', '{{.Server.Version}} {{.Server.Os}}'])
      const [version = '', os = ''] = asked.stdout.trim().split(/\s+/u)
      // Only one word counts as an answer, such as 29.1.3 or a build's `dev`.
      if (asked.code !== 0 || !/^\S+$/u.test(version)) {
        // not-copy: the status script's own line, read back into the words that every place says.
        const status = parseDockerStatus(at.timedOut ? '' : '@@docker not-running', input.where)
        return { status, said: lastLine(at.end(asked.code)) }
      }
      if (os.toLowerCase() === 'windows')
        return {
          status: {
            state: 'unusable',
            words: copy.main.environments.container.windowsDocker.needsLinuxContainers,
            imageReady: false,
            canStart: null,
            version,
          },
          said: '',
        }
      const shown = await at.run(['context', 'show'], { quiet: true })
      const image = await at.run([...dockerContextArgs(input.context), 'image', 'inspect', checkImage(input.image)], {
        quiet: true,
      })
      // Read back as the status script's lines, so that the words are the ones that every place says.
      // not-copy: the status script's own lines, which the parser reads and no person sees.
      const lines = [
        `@@docker ready ${version}`,
        `@@context ${captured(shown.stdout).trim()}`,
        `@@image ${image.code === 0 ? 'present' : 'absent'}`,
      ].join('\n')
      return { status: { ...parseDockerStatus(lines, input.where), dockerOnWindows: true }, said: '' }
    },

    async arch(context, options) {
      const at = step(options.timeoutMs)
      const asked = await at.run([...dockerContextArgs(context), 'version', '--format', '{{.Server.Arch}}'], {
        quiet: true,
      })
      const arch = captured(asked.stdout)
      return /^\S*$/u.test(arch) ? arch : ''
    },

    async pull(input, options) {
      const context = dockerContextArgs(input.context)
      const published = checkPublished(input.published)
      const image = checkImage(input.image)
      // not-copy: The recipe digest is BuildDog's own, so only a programming mistake reaches this.
      if (!/^[a-f0-9]{64}$/u.test(input.recipe)) throw new Error('Not a recipe digest.')
      const at = step(options.timeoutMs)
      const timedOut = () => ({ pulled: null, timedOut: true, said: lastLine(at.end(null)) })
      const failed = (said: string) => ({ pulled: 'failed' as const, timedOut: false, said })
      const pulled = await at.run([...context, 'pull', '-q', published], { quiet: true })
      if (pulled.code === null) return timedOut()
      if (pulled.code !== 0) return failed(lastSaid(pulled))
      // not-copy: a Go template that Docker reads.
      const template = `{{ index .Config.Labels "${RECIPE_LABEL}" }}`
      const got = await at.run([...context, 'image', 'inspect', '--format', template, published], { quiet: true })
      if (got.code === null) return timedOut()
      if (captured(got.stdout) !== input.recipe) {
        await at.run([...context, 'image', 'rm', published], { quiet: true })
        return { pulled: 'mismatch', timedOut: false, said: '' }
      }
      const tagged = await at.run([...context, 'tag', published, image], { quiet: true })
      if (tagged.code === null) return timedOut()
      await at.run([...context, 'image', 'rm', published], { quiet: true })
      if (tagged.code !== 0) return failed(lastSaid(tagged))
      return { pulled: 'ok', timedOut: false, said: '' }
    },

    async build(input, options) {
      const at = step(options.timeoutMs)
      const built = await at.run(
        [
          ...dockerContextArgs(input.context),
          'build',
          '-q',
          '-t',
          checkImage(input.image),
          '--label',
          `${IMAGE_LABEL}=agent`,
          '-',
        ],
        { input: input.dockerfile.replace(/\n$/u, '') + '\n' },
      )
      return stepEnd(at.end(built.code))
    },

    async buildFromContext(input, options) {
      const at = step(options.timeoutMs)
      const built = await at.run(
        [
          ...dockerContextArgs(input.context),
          'build',
          '-q',
          '-t',
          checkImage(input.image),
          '--label',
          `${IMAGE_LABEL}=agent`,
          '-',
        ],
        { input: input.archive },
      )
      return stepEnd(at.end(built.code))
    },

    async run(input, options) {
      const context = dockerContextArgs(input.context)
      const args = runContainerArgs(input)
      const at = step(options.timeoutMs)
      for (const volume of [...args.volumes, args.run]) {
        const made = await at.run([...context, ...volume])
        // A run that fails ends the step with its failure: nothing after it may claim the container runs.
        if (made.code !== 0) return stepEnd(at.end(made.code === null ? null : 4))
      }
      return { ok: true }
    },

    async prepareLogins(name, context, options) {
      const at = step(options.timeoutMs)
      const prepared = await at.run([
        ...dockerContextArgs(context),
        'exec',
        '-u',
        CONTAINER_USER,
        '-e',
        `HOME=${CONTAINER_HOME}`,
        checkName(name),
        'sh',
        '-c',
        options.chat ? prepareChatLoginsLines(options.chat.cli) : prepareLoginsLines(),
      ])
      return stepEnd(at.end(prepared.code))
    },

    execChannel(name, context) {
      const words = dockerContextArgs(context)
      const checked = checkName(name)
      return new DockerExecChannel(
        file,
        spawnDocker,
        [...words, 'start', checked],
        [
          ...words,
          'exec',
          '-i',
          '-u',
          CONTAINER_USER,
          '-w',
          CONTAINER_HOME,
          '-e',
          `HOME=${CONTAINER_HOME}`,
          checked,
          'sh',
          '-s',
        ],
      )
    },

    async stop(name, context, options) {
      const words = dockerContextArgs(context)
      const checked = checkName(name)
      const at = step(options.timeoutMs)
      const label = await labelOf(at, words, checked)
      if (!label) return { stopped: null, said: lastLine(at.end(null)) }
      if ('absent' in label) {
        if (label.absent) return { stopped: 'absent', said: '' }
        at.complain(label.said)
        return { stopped: 'failed', said: lastLine(at.end(4)) }
      }
      if (label.label !== '1') return { stopped: 'not-ours', said: '' }
      const stopped = await at.run([...words, 'stop', '-t', '10', checked])
      if (stopped.code !== 0) return { stopped: stopped.code === null ? null : 'failed', said: lastLine(at.end(4)) }
      return { stopped: 'yes', said: '' }
    },

    async remove(name, context, options) {
      const words = dockerContextArgs(context)
      const checked = checkName(name)
      const at = step(options.timeoutMs)
      const ended = (removed: string | null, code: number | null) => {
        const result = at.end(code)
        return {
          removed: result.code === null ? null : removed,
          timedOut: result.code === null,
          said: lastLine(result),
        }
      }
      // Docker must answer first: a container is called gone only when Docker says that it has no such container.
      const answered = await at.run([...words, 'version', '--format', '{{.Server.Version}}'], { quiet: true })
      if (answered.code !== 0) return ended('no-docker', answered.code === null ? null : 4)
      const label = await labelOf(at, words, checked)
      if (!label) return ended(null, null)
      if ('absent' in label) {
        if (label.absent) {
          if (!options.keepHome) await removeHomeVolume(at, words, checked)
          return ended('absent', 0)
        }
        at.complain(label.said)
        return ended('failed', 4)
      }
      if (label.label !== '1') return ended('not-ours', 3)
      const removed = await at.run([...words, 'rm', '-f', checked])
      if (removed.code !== 0) return ended('failed', removed.code === null ? null : 4)
      if (!options.keepHome) await removeHomeVolume(at, words, checked)
      return ended('yes', 0)
    },

    async removeResidentsLogins(volume, context, options) {
      const words = dockerContextArgs(context)
      const logins = checkResidentsLogins(volume)
      const at = step(options.timeoutMs)
      const labelled = await at.run([...words, 'volume', 'inspect', '-f', LOGINS_LABEL_TEMPLATE, logins], {
        quiet: true,
      })
      if (labelled.code !== 0 || captured(labelled.stdout) !== '1')
        return labelled.code === null ? stepEnd(at.end(null)) : { ok: true }
      const removed = await at.run([...words, 'volume', 'rm', logins])
      return stepEnd(at.end(removed.code))
    },

    async installAgent(input, options) {
      const words = dockerContextArgs(input.context)
      const args = installAgentArgs(input)
      const at = step(options.timeoutMs)
      const made = await at.run([...words, ...args.volume])
      if (made.code !== 0) return parseAgentInstall(at.end(made.code === null ? null : 4))
      const installed = await at.run([...words, ...args.helper, 'sh', '-c', installAgentLines(input.agent)], {
        keep: true,
        onLine: (line) => {
          if (line === AGENT_INSTALLING_LINE) options.onInstalling?.()
        },
      })
      return parseAgentInstall(at.end(installed.code))
    },

    async clone(input, options) {
      const words = dockerContextArgs(input.context)
      const name = checkName(input.name)
      const path = clonePath(input.folder)
      const exec = [...words, 'exec', '-u', CONTAINER_USER, '-e', `HOME=${CONTAINER_HOME}`, '-w', CONTAINER_HOME, name]
      const at = step(options.timeoutMs)
      const started = await at.run([...words, 'start', name])
      if (started.code !== 0) return parseClone(at.end(started.code === null ? null : 125))
      let mirror = ''
      if (input.cache) {
        const named = checkMirror(input.cache.mirror)
        // A folder already there is said before the cache is fetched into for nothing.
        const there = await at.run([...exec, 'test', '-e', path])
        if (there.code === null) return parseClone(at.end(null))
        if (there.code === 0) {
          // not-copy: the clone script's own line, which the parser reads and no person sees.
          at.say(`@@clone exists ${path}`)
          return parseClone(at.end(3))
        }
        const args = mirrorFetchArgs(input.cache)
        const made = await at.run([...words, ...args.volume])
        if (made.code === null) return parseClone(at.end(null))
        const fetched =
          made.code === 0
            ? await at.run(
                [...words, ...args.helper, 'sh', '-c', mirrorFetchLines(input.cache.mirror), 'sh', input.address],
                { quiet: true },
              )
            : null
        if (fetched?.code === null) return parseClone(at.end(null))
        if (fetched?.code === 0) mirror = `${REPOS_ROOT}/${named}`
        else at.say(`@@cache failed ${fetched ? lastSaid(fetched) : ''}`.trimEnd())
      }
      const cloned = await at.run([...exec, 'sh', '-c', cloneLines(path), 'sh', input.address, mirror], {
        keep: true,
      })
      if (cloned.code === null) return parseClone(at.end(null))
      // not-copy: the clone script's own line, which the parser reads and no person sees.
      if (cloned.code !== 0) at.say('@@clone failed')
      return parseClone(at.end(0))
    },

    async repoCache(input, options) {
      const at = step(options.timeoutMs)
      const repos = checkReposVolume(input.volume)
      const ran = await volumeHelper(at, dockerContextArgs(null), {
        volume: repos,
        mount: repoCacheMount(repos, false),
        lines: repoCacheLines(),
      })
      const result = at.end(typeof ran === 'string' ? 0 : ran)
      const said = /^@@cache (\d+)\s+(\d+)$/mu.exec(result.stdout)
      return {
        cache: said ? { bytes: Number.parseInt(said[1]!, 10) * 1024, mirrors: Number.parseInt(said[2]!, 10) } : null,
        failed: result.code !== 0,
        said: lastLine(result),
      }
    },

    async clearRepoCache(input, options) {
      const at = step(options.timeoutMs)
      const repos = checkReposVolume(input.volume)
      const ran = await volumeHelper(at, dockerContextArgs(null), {
        volume: repos,
        mount: repoCacheMount(repos, true),
        lines: clearCacheLines(),
      })
      const result = at.end(typeof ran === 'string' ? 0 : ran)
      if (typeof ran === 'string') return { cleared: ran, said: '' }
      return { cleared: /^@@cleared (\S+)/mu.exec(result.stdout)?.[1] ?? null, said: lastLine(result) }
    },

    async gitHubSignedIn(input, options) {
      const at = step(options.timeoutMs)
      const logins = checkLoginsVolume(input.loginsVolume ?? CHAT_LOGINS_VOLUME)
      const ran = await volumeHelper(at, dockerContextArgs(null), {
        volume: logins,
        mount: `${logins}:${LOGINS_ROOT}:ro`,
        lines: gitHubSignedInLines(),
      })
      if (ran === 'none' || ran === 'no-image') return false
      const said = /^@@github (yes|no)$/mu.exec(at.end(ran).stdout)?.[1]
      return said ? said === 'yes' : null
    },

    async unpushed(name, context, options) {
      const words = dockerContextArgs(context)
      const checked = checkName(name)
      const at = step(options.timeoutMs)
      // One that was stopped (a chat's, while its chat rests) is stopped again once it has been looked in.
      const was = await at.run([...words, 'inspect', '-f', '{{.State.Running}}', checked], { quiet: true })
      const started = await at.run([...words, 'start', checked])
      if (started.code !== 0) {
        const result = at.end(started.code === null ? null : 125)
        return { work: parseUnpushed(result.stdout), said: lastLine(result) }
      }
      const looked = await at.run(
        [...words, 'exec', '-u', CONTAINER_USER, '-e', `HOME=${CONTAINER_HOME}`, checked, 'sh', '-c', unpushedLines()],
        { keep: true },
      )
      if (!at.timedOut && captured(was.stdout) === 'false')
        await at.run([...words, 'stop', '-t', '10', checked], { quiet: true })
      const result = at.end(looked.code)
      return { work: parseUnpushed(result.stdout), said: lastLine(result) }
    },

    async startDocker(options) {
      const deadline = Date.now() + options.timeoutMs
      const failed = (error: unknown): StepEnd => ({
        ok: false,
        timedOut: false,
        said: error instanceof Error ? error.message : String(error),
      })
      try {
        if (!exe.openDockerDesktop)
          throw new Error(copy.main.environments.container.windowsDocker.dockerDesktopNotFound)
        await exe.openDockerDesktop()
      } catch (error) {
        return failed(error)
      }
      // Docker Desktop opens at once and its engine comes up later: it has started once Docker answers.
      let said = ''
      for (;;) {
        let asked: Call
        try {
          asked = await call(['version', '--format', '{{.Server.Version}}'], deadline, {})
        } catch (error) {
          return failed(error)
        }
        if (asked.code === 0 && /^\S+$/u.test(asked.stdout.trim())) return { ok: true }
        said = lastLine(asked) || said
        const left = deadline - Date.now()
        if (left <= 0) return { ok: false, timedOut: true, said }
        await new Promise((resolve) => setTimeout(resolve, Math.min(exe.pollMs ?? 2000, left)))
      }
    },

    async installDocker() {
      // Never offered on Windows: a PC with no Docker is linked to Docker's installer.
      return { ok: false, timedOut: false, said: '' }
    },
  }
}

/**
 * The chat's exec channel on Windows: `docker.exe start <name>`, then a
 * long-lived `docker.exe exec -i … sh -s` whose pipes are the connection.
 * What the caller writes to `stdin` is held until the exec is under way, as
 * `holdUntil` holds it for a script, so the shell inside the container reads
 * all of it. A start that fails closes the channel with 125, as the script
 * does, with Docker's words on stderr.
 */
class DockerExecChannel extends EventEmitter implements ExecChannel {
  readonly stdin = new PassThrough()
  readonly stdout = new PassThrough()
  readonly stderr = new PassThrough()
  private current: ChildProcessWithoutNullStreams | null = null
  private killed = false
  private closed = false

  constructor(
    file: () => Promise<string>,
    spawnDocker: (path: string, args: readonly string[]) => ChildProcessWithoutNullStreams,
    start: readonly string[],
    exec: readonly string[],
  ) {
    super()
    this.stdin.on('error', () => undefined)
    void this.open(file, spawnDocker, start, exec)
  }

  private async open(
    file: () => Promise<string>,
    spawnDocker: (path: string, args: readonly string[]) => ChildProcessWithoutNullStreams,
    start: readonly string[],
    exec: readonly string[],
  ): Promise<void> {
    let path: string
    try {
      path = await file()
    } catch (error) {
      this.fail(error)
      return
    }
    if (this.killed) return this.finish(null)
    const started = await this.runToEnd(spawnDocker(path, start))
    if (started instanceof Error) return this.fail(started)
    if (this.killed) return this.finish(null)
    if (started !== 0) return this.finish(125)
    const child = spawnDocker(path, exec)
    this.current = child
    child.stdin.on('error', () => undefined)
    this.stdin.pipe(child.stdin)
    child.stdout.pipe(this.stdout, { end: false })
    child.stderr.on('data', (chunk: Buffer) => this.stderr.write(chunk))
    child.once('error', (error) => this.fail(error))
    child.once('close', (code) => this.finish(code))
  }

  /** A short call to its end: its exit code, or the error that kept it from starting. */
  private runToEnd(child: ChildProcessWithoutNullStreams): Promise<number | null | Error> {
    this.current = child
    child.stdin.on('error', () => undefined)
    child.stdin.end()
    child.stdout.resume()
    child.stderr.on('data', (chunk: Buffer) => this.stderr.write(chunk))
    return new Promise((resolve) => {
      child.once('error', resolve)
      child.once('close', resolve)
    })
  }

  private finish(code: number | null): void {
    if (this.closed) return
    this.closed = true
    this.stdout.end()
    this.stderr.end()
    setImmediate(() => this.emit('close', code))
  }

  private fail(error: unknown): void {
    if (this.closed) return
    this.closed = true
    this.stdout.end()
    this.stderr.end()
    this.emit('error', error instanceof Error ? error : new Error(String(error)))
  }

  kill(): void {
    this.killed = true
    if (this.current) endTree(this.current)
  }
}
