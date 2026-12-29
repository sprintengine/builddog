import { chmodSync, existsSync, mkdirSync, symlinkSync, writeFileSync } from 'node:fs'
import { delimiter, isAbsolute, join } from 'node:path'

const STAND_INS = join(__dirname, 'docker', 'bin')

/**
 * The PATH and SHELL for a test that runs a whole server, so that the only
 * agent CLI it can find is the stand-in `opencode` of tests/docker/bin.
 *
 * Putting the stand-in first on PATH is not enough. The server asks the
 * person's login shell for its PATH and looks there first, and on a Mac that
 * answer puts Homebrew's folder ahead, so the tests ran the machine's real
 * `opencode`. One that outlived its server took tens of gigabytes of memory.
 *
 * `folder` is a scratch folder of the test's own.
 */
export function standInPrograms(folder: string): { PATH: string; SHELL?: string } {
  const inherited = process.env.PATH ?? ''
  if (process.platform === 'win32') return { PATH: [STAND_INS, inherited].join(delimiter) }

  const bin = join(folder, 'bin')
  mkdirSync(bin, { recursive: true })
  const find = (name: string) =>
    inherited
      .split(delimiter)
      .filter(isAbsolute)
      .map((directory) => join(directory, name))
      .find((path) => existsSync(path))
  const programs = { opencode: join(STAND_INS, 'opencode'), node: process.execPath, git: find('git'), ssh: find('ssh') }
  for (const [name, target] of Object.entries(programs)) {
    if (target && !existsSync(join(bin, name))) symlinkSync(target, join(bin, name))
  }

  // The server asks only a shell that is named zsh or bash for its PATH. This
  // one reads no startup files, so it answers with the PATH it was given.
  const shell = join(folder, 'shell', 'bash')
  mkdirSync(join(folder, 'shell'), { recursive: true })
  writeFileSync(
    shell,
    `#!/bin/sh
case "$1" in
  -*c) shift; exec /bin/bash --norc --noprofile -c "$@" ;;
esac
exec /bin/bash --norc --noprofile "$@"
`,
  )
  chmodSync(shell, 0o755)
  return { PATH: [bin, '/usr/bin', '/bin', '/usr/sbin', '/sbin'].join(delimiter), SHELL: shell }
}
