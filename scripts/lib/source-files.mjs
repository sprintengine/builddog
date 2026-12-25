// What the source gates share: which tree they scan, how they walk it, where a
// match is, and how a gate that only lists its findings ends.

import { existsSync, readdirSync } from 'node:fs'
import { join } from 'node:path'

/** A path as the gates name it, on every platform. */
export function toPosix(path) {
  return path.replace(/\\/g, '/')
}

/** The tree a gate scans: `--root <dir>` when it is given (the gates' own probes), else this checkout. */
export function scanRoot() {
  const flag = process.argv.indexOf('--root')
  return flag !== -1 ? process.argv[flag + 1] : process.cwd()
}

/**
 * Every file under `root/dir` whose name `keep` accepts, as a path from
 * `root`. Folders named in `skipDirs` are not entered, and a folder that is
 * not there has no files.
 */
export function* walkFiles(root, dir, keep, skipDirs = new Set()) {
  if (!existsSync(join(root, dir))) return
  for (const entry of readdirSync(join(root, dir), { withFileTypes: true })) {
    const path = `${dir}/${entry.name}`
    if (entry.isDirectory()) {
      if (!skipDirs.has(entry.name)) yield* walkFiles(root, path, keep, skipDirs)
    } else if (keep(entry.name)) yield path
  }
}

/** The offset at which each line of `source` starts, for `lineOf`. */
export function lineStarts(source) {
  const starts = [0]
  for (let at = source.indexOf('\n'); at !== -1; at = source.indexOf('\n', at + 1)) starts.push(at + 1)
  return starts
}

/** The 1-based line that `index` is on. */
export function lineOf(starts, index) {
  let lo = 0
  let hi = starts.length - 1
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1
    if (starts[mid] <= index) lo = mid
    else hi = mid - 1
  }
  return lo + 1
}

/** The 1-based line and column of `index`. */
export function locationOf(starts, index) {
  const line = lineOf(starts, index)
  return { line, column: index - starts[line - 1] + 1 }
}

/** Ends a gate: its findings and exit 1 when there are any, else the line that says it passed. */
export function finish(violations, { failed, hint, passed }) {
  if (violations.length === 0) {
    console.log(passed)
    return
  }
  console.error(`${failed}:`)
  for (const violation of violations) console.error(`  ${violation}`)
  if (hint) console.error(hint)
  process.exit(1)
}
