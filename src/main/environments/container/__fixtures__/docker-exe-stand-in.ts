import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { windowsDocker, type DockerExe } from '../windows-docker-driver'

// The stand-in `docker.exe` (docker-exe.cjs), run with this Node as
// `node docker-exe.cjs …`. Its path is given in full and nothing is
// looked for on PATH, and the stand-in itself starts nothing, so a real
// `docker` on the machine, or on a CI runner, can never answer in its place.

/** One set answer: see docker-exe.cjs. */
export type StandInAnswer = {
  when: string
  stdout?: string
  stderr?: string
  code?: number
  after?: number
  echo?: boolean
  hang?: boolean
}

const STAND_IN = join(__dirname, 'docker-exe.cjs')
const made: string[] = []

/** The Windows steps over a stand-in that gives `answers`, and the calls that it was given. */
export function standInDocker(answers: StandInAnswer[], more: Omit<DockerExe, 'file' | 'prefix' | 'env'> = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'se-docker-exe-'))
  made.push(dir)
  const log = join(dir, 'calls.jsonl')
  const answersFile = join(dir, 'answers.json')
  writeFileSync(answersFile, JSON.stringify(answers))
  const driver = windowsDocker({
    file: process.execPath,
    prefix: [STAND_IN],
    // Nothing of the machine's own: no PATH, so not even Node could find a docker.
    env: { STAND_IN_LOG: log, STAND_IN_ANSWERS: answersFile },
    ...more,
  })
  const calls = (): Array<{ args: string[]; stdin?: Buffer; path?: string; child?: number }> =>
    existsSync(log)
      ? readFileSync(log, 'utf8')
          .split('\n')
          .filter(Boolean)
          .map((line) => {
            const call = JSON.parse(line) as { args: string[]; stdin?: string; path?: string; child?: number }
            return {
              args: call.args,
              ...(call.stdin ? { stdin: Buffer.from(call.stdin, 'base64') } : {}),
              ...(call.path !== undefined ? { path: call.path } : {}),
              ...(call.child !== undefined ? { child: call.child } : {}),
            }
          })
      : []
  return { driver, calls, args: () => calls().map((call) => call.args) }
}

/** Remove every stand-in's folder. */
export function removeStandIns(): void {
  for (const dir of made.splice(0)) rmSync(dir, { recursive: true, force: true })
}
