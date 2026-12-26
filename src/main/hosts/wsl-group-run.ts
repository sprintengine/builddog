import { runSpawnDescriptor, type RunOutcome, type SpawnDescriptor } from '../process-run'
import { runWslScript, wslLoginScript, wslScriptDescriptor, type WslScriptRunner } from './wsl-distro'

// A long command in a WSL distribution that can be stopped. Ending `wsl.exe`
// does not reach the Linux processes it started, so the command runs in a
// process group of its own there, says that group's number first, and is ended
// by a second script in the same distribution.

const GROUP_LINE = 'BUILDDOG_GROUP:'
/** How long a stop waits for a slow login profile to reach the command. */
const GROUP_WAIT_MS = 15_000

// Job control gives a command in the background a group of its own, whose
// number is its first process's. It is off again inside, where it would give
// each step a group of its own in turn.
// not-copy-block: A shell script.
const inOwnGroup = (script: string): string =>
  `set -m\n{\nset +m\n${script}\n} </dev/null &\nprintf '${GROUP_LINE}%s\\n' "$!"\nwait "$!"\nexit $?`

// Nothing can refuse this signal, so once the script has run, the group is over.
// not-copy-block: A shell script.
const endGroup = (group: number): string => `kill -9 -${group} 2>/dev/null; true`

/** `leftRunning`: it was to be stopped, and may still be going on in the distribution. */
export type WslGroupOutcome = RunOutcome & { leftRunning?: true }

/**
 * Runs `script` in a login shell of the distribution. `signal` and `timeoutMs`
 * end everything it started there before the outcome says that it was stopped.
 */
export async function runInWslGroup(
  distro: string | null,
  script: string,
  options: { onData: (chunk: string) => void; env?: NodeJS.ProcessEnv; timeoutMs: number; signal?: AbortSignal },
  deps: { descriptor?: (script: string) => SpawnDescriptor; runScript?: WslScriptRunner } = {},
): Promise<WslGroupOutcome> {
  const descriptor = deps.descriptor ?? ((text: string) => wslScriptDescriptor(distro, text))
  const runScript = deps.runScript ?? runWslScript
  let tellGroup: (group: number | null) => void = () => undefined
  const group = new Promise<number | null>((resolve) => (tellGroup = resolve))
  let unread: string | null = ''
  // The line with the group is ours; everything else is passed on as it comes.
  const onData = (chunk: string) => {
    if (unread === null) return options.onData(chunk)
    unread += chunk
    const line = new RegExp(`${GROUP_LINE}(\\d+)\\r?\\n`).exec(unread)
    if (!line) return
    tellGroup(Number(line[1]))
    const rest = unread.replace(line[0], '')
    unread = null
    if (rest) options.onData(rest)
  }

  const shell = new AbortController()
  let stopping: Promise<void> | null = null
  let timedOut = false
  let ended = false
  const stop = () => {
    stopping ??= (async () => {
      let timer: ReturnType<typeof setTimeout> | undefined
      const late = new Promise<null>((resolve) => (timer = setTimeout(() => resolve(null), GROUP_WAIT_MS)))
      const found = await Promise.race([group, late])
      clearTimeout(timer)
      if (found !== null && found > 1) {
        const answer = await runScript(distro, endGroup(found), { timeoutMs: 15_000 }).catch(() => null)
        ended = answer?.code === 0
      }
      shell.abort()
    })()
  }
  const timer = setTimeout(() => {
    timedOut = true
    stop()
  }, options.timeoutMs)
  if (options.signal?.aborted) stop()
  else options.signal?.addEventListener('abort', stop, { once: true })
  const outcome = await runSpawnDescriptor(descriptor(wslLoginScript(inOwnGroup(script))), {
    onData,
    ...(options.env ? { env: options.env } : {}),
    signal: shell.signal,
  })
  clearTimeout(timer)
  options.signal?.removeEventListener('abort', stop)
  tellGroup(null)
  if (unread) options.onData(unread)
  if (!stopping || outcome.spawnFailed) return outcome
  await stopping
  return {
    ...outcome,
    timedOut,
    aborted: !timedOut,
    ...(ended ? {} : { leftRunning: true as const }),
  }
}
