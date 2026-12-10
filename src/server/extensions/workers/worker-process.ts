import { fork, type ChildProcess } from 'node:child_process'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import type { Readable } from 'node:stream'

import { buildWorkerEnv } from './worker-env'
import {
  WORKER_CALL_TIMEOUT_MS,
  WORKER_READY_TIMEOUT_MS,
  WORKER_SHUTDOWN_GRACE_MS,
  type WorkerCallMessage,
  type WorkerError,
  type WorkerHostAnswerMessage,
  type WorkerHostCallMessage,
  type WorkerInitMessage,
  type WorkerSurfaceCloseMessage,
  type WorkerSurfaceDownMessage,
  type WorkerToServerMessage,
} from './worker-protocol'
import { copy } from '../../../shared/copy'

const words = copy.server.extensions.workers.workerProcess

// One extension's worker process, as the server holds it: forked from our own
// entry (worker-entry.ts) with Studio's Node flags cleared and the environment
// scrubbed (worker-env.ts), its output written to the extension's log, and
// every call into it answered or timed out. What it may do, who it serves and
// when it starts and stops are decided above this (worker-session.ts,
// worker-manager.ts).

/**
 * The only V8 flags a worker runs with. Uncapped, V8 lets the young
 * generation of a busy worker grow to 32 MB semi-spaces (64 MB under the
 * Electron binary run as Node), and an idle worker keeps whatever it grew to.
 * Capping each semi-space at 4 MB halved the young generation of a stand-in
 * worker (13.5 to 7 MB after 5,000 light calls, 16 to 8 MB after 2,000 calls
 * that each parse 1.5 MB of JSON), and its resident memory once idle went from
 * 87.7 to 80.8 MB and from 90.9 to 82.8 MB. The light calls took the same time;
 * the heavy ones took about 10% longer (4.2 against 4.6 seconds for 2,000).
 * The flag is honoured both by Node and by Electron run as Node.
 */
export const WORKER_V8_FLAGS: readonly string[] = ['--max-semi-space-size=4']

/** Where the worker entry was built: beside this file's bundle, unpacked when the app is an archive. */
export function resolveWorkerEntryPath(dir: string = __dirname): string {
  const candidates = ['extension-worker.js', 'extension-worker.cjs'].map((name) =>
    join(dir.replace(/([\\/])app\.asar([\\/])/u, '$1app.asar.unpacked$2'), name),
  )
  return candidates.find((candidate) => existsSync(candidate)) ?? candidates[0]!
}

/**
 * Studio's own copy of the extension SDK package, which a worker's
 * `import … from '@builddog/extension-sdk'` loads when the extension does
 * not carry one: beside the app in an installed build (`extension-sdk-runtime`,
 * package.json `build.extraResources`), the checkout's in development. Null
 * when it is not there (a checkout whose SDK was never built).
 */
export function resolveExtensionSdkRoot(resourcesDir: string | null, appRoot: string): string | null {
  const candidates = [
    ...(resourcesDir ? [join(resourcesDir, 'extension-sdk-runtime')] : []),
    join(appRoot, 'packages', 'extension-sdk'),
  ]
  return candidates.find((candidate) => existsSync(join(candidate, 'dist', 'index.js'))) ?? null
}

type DistributiveOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never

/** A call the server makes into a worker, but for the invocation it runs as. */
export type WorkerCall = DistributiveOmit<
  Extract<
    WorkerCallMessage,
    {
      kind:
        'method' | 'tool' | 'callback' | 'hook' | 'event' | 'surface-subscribe' | 'surface-reopen' | 'surface-receive'
    }
  >,
  't' | 'id' | 'invocation'
>

export type WorkerProcessOptions = {
  extensionId: string
  /** The entry to fork (resolveWorkerEntryPath). */
  entryPath: string
  init: Omit<WorkerInitMessage, 't'>
  /** One line of the worker's own output, for its log. */
  log: (stream: 'stdout' | 'stderr', line: string) => void
  /** A call the worker makes into Studio; answered with what the promise settles to. */
  onHostCall: (message: WorkerHostCallMessage) => Promise<Omit<WorkerHostAnswerMessage, 't' | 'id'>>
  /** Its startup hooks have run. */
  onStarted?: () => void
  /**
   * What it says to a viewer of one of its surface panels: an envelope, as
   * the JSON text it sent, or that the panel ended the viewer. Nothing in
   * either is trusted: the worker may send anything.
   */
  onSurface?: (message: WorkerSurfaceDownMessage | WorkerSurfaceCloseMessage) => void
  /**
   * The process as soon as it is forked, before it is ready: what Studio
   * calls back while it activates (a listener's first delivery) goes through it.
   */
  onSpawn?: (process: WorkerProcess) => void
  readyTimeoutMs?: number
  callTimeoutMs?: number
  /** Stops a start still under way. */
  signal?: AbortSignal
  /** For tests: what runs the entry. */
  execPath?: string
}

export type WorkerProcess = {
  readonly pid: number | undefined
  call(call: WorkerCall & { invocation: string }, timeoutMs?: number): Promise<unknown>
  /** Calls answered or pending, and the time of the last thing that happened. */
  inFlight(): number
  lastActivityAt(): number
  /**
   * Ask it to stop (its shutdown hooks run as `invocation`), and kill it after
   * the grace period. A call still in flight fails with `reason`.
   */
  stop(invocation: string, reason?: string, graceMs?: number): Promise<void>
  kill(): void
  /** A viewer of one of its surface panels went (`surface-leave`). */
  leaveSurface(panel: string, viewer: string): void
  /** Called once when it exits, with whether it was asked to. */
  onExit(listener: (exit: { code: number | null; signal: NodeJS.Signals | null; requested: boolean }) => void): void
  exited(): boolean
}

/** A failure of a call into the worker, with the code the caller tells apart. */
export class WorkerCallError extends Error {
  readonly code: string | undefined
  readonly invalidParams: boolean
  constructor(error: WorkerError) {
    super(error.message)
    this.name = error.name && error.name !== 'Error' ? error.name : 'WorkerCallError'
    this.code = error.code
    this.invalidParams = error.invalidParams === true
  }
}

function pipeLines(stream: Readable | null, write: (line: string) => void): void {
  if (!stream) return
  let buffered = ''
  stream.setEncoding('utf8')
  stream.on('data', (chunk: string) => {
    buffered += chunk
    let at = buffered.indexOf('\n')
    while (at >= 0) {
      write(buffered.slice(0, at))
      buffered = buffered.slice(at + 1)
      at = buffered.indexOf('\n')
    }
    // A line with no end is cut at 64 KiB rather than held forever.
    if (buffered.length > 65_536) {
      write(buffered)
      buffered = ''
    }
  })
  stream.on('end', () => {
    if (buffered) write(buffered)
    buffered = ''
  })
}

export function startWorkerProcess(options: WorkerProcessOptions): Promise<WorkerProcess> {
  const { extensionId } = options
  const readyTimeoutMs = options.readyTimeoutMs ?? WORKER_READY_TIMEOUT_MS
  const callTimeoutMs = options.callTimeoutMs ?? WORKER_CALL_TIMEOUT_MS
  const child: ChildProcess = fork(options.entryPath, [], {
    execPath: options.execPath ?? process.execPath,
    // Studio's own inspector and loader flags must not run in third-party
    // code, so the worker gets only its own V8 flags, not the server's.
    execArgv: [...WORKER_V8_FLAGS],
    env: buildWorkerEnv(),
    // Structured clone, so a Map or a Date crosses as itself.
    serialization: 'advanced',
    stdio: ['ignore', 'pipe', 'pipe', 'ipc'],
  })
  pipeLines(child.stdout, (line) => options.log('stdout', line))
  pipeLines(child.stderr, (line) => options.log('stderr', line))

  const pending = new Map<
    number,
    { resolve: (value: unknown) => void; reject: (error: Error) => void; timer: NodeJS.Timeout }
  >()
  const exitListeners: Array<
    (exit: { code: number | null; signal: NodeJS.Signals | null; requested: boolean }) => void
  > = []
  let nextId = 0
  let exited = false
  let requested = false
  let lastActivity = Date.now()
  let exitInfo: { code: number | null; signal: NodeJS.Signals | null } = { code: null, signal: null }

  const sendToChild = (message: unknown): void => {
    if (child.connected) child.send(message as never)
  }
  const rejectAll = (reason: string): void => {
    for (const [id, entry] of pending) {
      clearTimeout(entry.timer)
      pending.delete(id)
      entry.reject(new WorkerCallError({ message: reason, code: 'worker_stopped' }))
    }
  }

  child.on('exit', (code, signal) => {
    exited = true
    exitInfo = { code, signal }
    rejectAll(
      requested ? words.stoppedBeforeItAnswered(extensionId) : words.exitedBeforeItAnswered(extensionId, signal, code),
    )
    for (const listener of exitListeners.splice(0)) listener({ ...exitInfo, requested })
  })
  // The channel can close while the process lives on: end it, so supervision sees it.
  child.on('disconnect', () => {
    if (!exited) child.kill('SIGKILL')
  })

  const handle: WorkerProcess = {
    get pid() {
      return child.pid
    },
    call(call, timeoutMs = callTimeoutMs) {
      if (exited || requested) {
        return Promise.reject(new WorkerCallError({ message: words.isNotRunning(extensionId), code: 'worker_stopped' }))
      }
      const id = nextId++
      lastActivity = Date.now()
      return new Promise<unknown>((resolve, reject) => {
        const timer = setTimeout(() => {
          pending.delete(id)
          lastActivity = Date.now()
          reject(
            new WorkerCallError({
              message: words.didNotAnswerWithin(extensionId, Math.round(timeoutMs / 1000)),
              code: 'timeout',
            }),
          )
        }, timeoutMs)
        pending.set(id, { resolve, reject, timer })
        try {
          sendToChild({ t: 'call', id, ...call })
        } catch (error) {
          clearTimeout(timer)
          pending.delete(id)
          reject(new WorkerCallError({ message: words.couldNotBeSentTheCall(extensionId, String(error)) }))
        }
      })
    },
    inFlight: () => pending.size,
    lastActivityAt: () => lastActivity,
    async stop(invocation, reason, graceMs = WORKER_SHUTDOWN_GRACE_MS) {
      if (exited) return
      if (requested) {
        await new Promise<void>((resolve) => (exited ? resolve() : exitListeners.push(() => resolve())))
        return
      }
      requested = true
      rejectAll(reason ?? words.stoppedBeforeItAnswered(extensionId))
      await new Promise<void>((resolve) => {
        exitListeners.push(() => {
          clearTimeout(killTimer)
          resolve()
        })
        const killTimer = setTimeout(() => child.kill('SIGKILL'), graceMs)
        try {
          sendToChild({ t: 'call', id: nextId++, invocation, kind: 'shutdown' })
        } catch {
          child.kill('SIGKILL')
        }
      })
    },
    kill() {
      if (!exited) child.kill('SIGKILL')
    },
    leaveSurface(panel, viewer) {
      if (exited || requested) return
      try {
        sendToChild({ t: 'surface-leave', panel, viewer })
      } catch {
        // A worker that cannot be told keeps the viewer until it stops, and sends it nothing that reaches anyone.
      }
    },
    onExit(listener) {
      if (exited) listener({ ...exitInfo, requested })
      else exitListeners.push(listener)
    },
    exited: () => exited,
  }

  options.onSpawn?.(handle)
  return new Promise<WorkerProcess>((resolve, reject) => {
    let settled = false
    const fail = (error: Error): void => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      options.signal?.removeEventListener('abort', onAbort)
      child.kill('SIGKILL')
      reject(error)
    }
    const timer = setTimeout(
      () => fail(new Error(words.didNotStartWithin(extensionId, Math.round(readyTimeoutMs / 1000)))),
      readyTimeoutMs,
    )
    const onAbort = (): void => fail(new Error(words.stoppedWhileItStarted(extensionId)))
    options.signal?.addEventListener('abort', onAbort, { once: true })
    child.on('error', (error) => {
      fail(new Error(words.couldNotRun(extensionId, error.message)))
      rejectAll(words.couldNotRun(extensionId, error.message))
    })
    child.on('exit', (code, signal) => fail(new Error(words.exitedWhileItStarted(extensionId, signal, code))))

    child.on('message', (raw: unknown) => {
      const message = raw as WorkerToServerMessage
      if (!message || typeof message !== 'object') return
      lastActivity = Date.now()
      switch (message.t) {
        case 'ready':
          if (settled) return
          settled = true
          clearTimeout(timer)
          options.signal?.removeEventListener('abort', onAbort)
          resolve(handle)
          return
        case 'started':
          options.onStarted?.()
          return
        case 'surface-down':
        case 'surface-close':
          options.onSurface?.(message)
          return
        case 'fatal':
          fail(new Error(words.failedToStart(extensionId, message.error.message)))
          return
        case 'answer': {
          const entry = pending.get(message.id)
          if (!entry) return
          pending.delete(message.id)
          clearTimeout(entry.timer)
          if (message.ok) entry.resolve(message.value)
          else entry.reject(new WorkerCallError(message.error))
          return
        }
        case 'host': {
          const id = message.id
          void options.onHostCall(message).then(
            (answer) => {
              lastActivity = Date.now()
              try {
                sendToChild({ t: 'host-answer', id, ...answer })
              } catch (error) {
                sendToChild({
                  t: 'host-answer',
                  id,
                  ok: false,
                  error: { message: words.answerCouldNotBeSent(String(error)) },
                })
              }
            },
            (error: unknown) =>
              sendToChild({
                t: 'host-answer',
                id,
                ok: false,
                error: { message: error instanceof Error ? error.message : String(error) },
              }),
          )
          return
        }
      }
    })

    if (options.signal?.aborted) {
      onAbort()
      return
    }
    try {
      sendToChild({ t: 'init', ...options.init })
    } catch (error) {
      fail(new Error(words.couldNotBeStarted(extensionId, String(error))))
    }
  })
}
