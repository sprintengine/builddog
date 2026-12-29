import { execFileSync } from 'node:child_process'
import { chmodSync, existsSync, mkdirSync, symlinkSync, writeFileSync } from 'node:fs'
import { delimiter, join } from 'node:path'

/**
 * The PATH and SHELL for a smoke test that runs the real server, so that it
 * cannot find the agent CLIs that are installed on this machine. The server
 * asks the person's login shell for its PATH and looks there first, so a PATH
 * alone does not hide them (see tests/stand-in-programs.ts).
 *
 * `folder` is a scratch folder. What the test puts in its `bin` is found first.
 */
export function plainPrograms(folder) {
  const bin = join(folder, 'bin')
  mkdirSync(bin, { recursive: true })
  if (process.platform === 'win32') return { PATH: [bin, process.env.PATH ?? ''].join(delimiter) }
  const git = execFileSync('/bin/sh', ['-c', 'command -v git || true'], { encoding: 'utf8' }).trim()
  for (const [name, target] of Object.entries({ node: process.execPath, git })) {
    if (target && !existsSync(join(bin, name))) symlinkSync(target, join(bin, name))
  }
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
