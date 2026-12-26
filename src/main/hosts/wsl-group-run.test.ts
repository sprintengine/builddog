import { existsSync, mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test, vi } from 'vitest'

import { runSpawnDescriptor } from '../process-run'
import type { WslScriptRunner } from './wsl-distro'
import { runInWslGroup } from './wsl-group-run'

// `sh` on this machine stands in for `wsl.exe`. Killing it kills that one
// process, as killing `wsl.exe` leaves the distribution's running.

const onPosix = test.skipIf(process.platform === 'win32')
const sh = (script: string) => ({ file: 'sh', args: ['-s'], stdin: script })
const runScript: WslScriptRunner = (_distro, script) => runSpawnDescriptor(sh(script))

/** Whether a process still runs. One that ended and waits to be collected does not. */
function alive(pid: number): boolean {
  try {
    process.kill(pid, 0)
    return !/^State:\s+Z/m.test(process.platform === 'linux' ? readFileSync(`/proc/${pid}/status`, 'utf8') : '')
  } catch {
    return false
  }
}

/** An installer that downloads in a process of its own, and would write `done` once it had. */
function installer() {
  const folder = mkdtempSync(join(tmpdir(), 'builddog-group-'))
  const pid = join(folder, 'pid')
  return {
    script: `(sleep 60 & echo $! > ${pid}; echo Downloading; wait) | cat\necho done > ${folder}/done`,
    child: () => Number(readFileSync(pid, 'utf8')),
    done: () => existsSync(join(folder, 'done')),
  }
}

onPosix('a command runs with its output and its exit code, and no word of its group', async () => {
  let printed = ''
  const outcome = await runInWslGroup(
    'Ubuntu',
    'echo one; read -r line || echo "no input"; exit 7',
    { onData: (chunk) => (printed += chunk), timeoutMs: 20_000 },
    { descriptor: sh, runScript },
  )
  expect(printed).toBe('one\nno input\n')
  expect([outcome.code, outcome.aborted, outcome.leftRunning]).toEqual([7, undefined, undefined])
})

onPosix('a command that is stopped is ended in the distribution, with everything that it started', async () => {
  const { script, child, done } = installer()
  const stop = new AbortController()
  const outcome = await runInWslGroup(
    'Ubuntu',
    script,
    { onData: (chunk) => void (chunk.includes('Downloading') && stop.abort()), timeoutMs: 20_000, signal: stop.signal },
    { descriptor: sh, runScript },
  )
  expect([outcome.aborted, outcome.leftRunning]).toEqual([true, undefined])
  expect([alive(child()), done()]).toEqual([false, false])
})

onPosix('one stopped before it has begun, and one at its deadline, are ended the same way', async () => {
  const early = installer()
  const outcome = await runInWslGroup(
    'Ubuntu',
    early.script,
    { onData: () => undefined, timeoutMs: 20_000, signal: AbortSignal.abort() },
    { descriptor: sh, runScript },
  )
  expect([outcome.aborted, outcome.leftRunning, early.done()]).toEqual([true, undefined, false])
  const late = installer()
  const timedOut = await runInWslGroup(
    'Ubuntu',
    late.script,
    { onData: () => undefined, timeoutMs: 1_500 },
    { descriptor: sh, runScript },
  )
  expect([timedOut.timedOut, timedOut.aborted, timedOut.leftRunning]).toEqual([true, false, undefined])
  await vi.waitFor(() => expect(alive(late.child())).toBe(false))
})

onPosix('a distribution that cannot end it is said to run it still', async () => {
  const { script, child } = installer()
  const stop = new AbortController()
  const outcome = await runInWslGroup(
    'Ubuntu',
    script,
    { onData: (chunk) => void (chunk.includes('Downloading') && stop.abort()), timeoutMs: 20_000, signal: stop.signal },
    { descriptor: sh, runScript: async () => ({ code: 1, stdout: '', stderr: '', timedOut: false }) },
  )
  expect(outcome.leftRunning).toBe(true)
  process.kill(child(), 'SIGKILL')
})
