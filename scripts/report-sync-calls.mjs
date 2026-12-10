#!/usr/bin/env node
// The calls that hold the main process or the server's thread until they
// finish, counted for each file under src/main and src/server, so that the
// count can only fall. Four families are counted:
//
//   - fs: the synchronous file calls (`readFileSync`, `existsSync`, `statSync`
//     and the rest of the `*Sync` family that `node:fs` exports).
//   - spawn: the synchronous spawns (`execSync`, `execFileSync`, `spawnSync`).
//   - db: a synchronous SQLite connection being opened (`new SyncConnection(…)`
//     or `new DatabaseSync(…)`). Each statement that runs on such a connection
//     is synchronous too, but its methods (`get`, `all`, `run`, `exec`) share
//     their names with a Map's and a RegExp's, so they are not counted.
//   - setInterval: every `setInterval(…)`, including `globalThis.setInterval`
//     and a timer that is handed in as a dependency (`clock.setInterval`).
//
// Usage:
//   npm run report:sync-calls                      # the counts, largest first
//   npm run report:sync-calls -- --json
//   npm run report:sync-calls -- --check           # exit 1 when a count differs from its baseline (CI, via npm run lint)
//   npm run report:sync-calls -- --write-baseline  # record today's counts
//
// The gate works like the copy gate (`scripts/report-copy.mjs`).
// `scripts/report-sync-calls-baseline.json` holds each file's count for each
// family, exactly. `--check` fails when a file has more than its baseline, or
// when a file that is not in the baseline has any. It also fails when a count
// has fallen, until `--write-baseline` locks the lower count in, so that every
// change to the baseline shows in review. To raise a count on purpose, run
// `--write-baseline` and say in the pull request why the new call has to be
// synchronous.
//
// How it counts: each file is parsed with oxc-parser, so comments, strings and
// type signatures are never counted. A call counts when its callee's name is
// one of the names above, either bare (`readFileSync(p)`) or as a member
// (`fs.readFileSync(p)`). What it cannot see:
//   - a function used by reference rather than called (`paths.filter(existsSync)`);
//   - a renamed import (`import { readFileSync as read }`) or a computed
//     member (`fs['readFileSync'](p)`);
//   - a synchronous call made inside a helper in another file or in a
//     dependency, which is counted once in the helper's file, not at each
//     caller;
//   - code kept in a string, such as the SQLite worker's source in
//     `src/server/db/sqlite.ts`;
//   - a local function or method that happens to share one of the names, which
//     is counted although it is not the Node call.

import { readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { parseSync, Visitor } from 'oxc-parser'

const repoRoot = resolve(import.meta.dirname, '..')
const ROOTS = ['src/main', 'src/server']
const BASELINE = 'scripts/report-sync-calls-baseline.json'
const EXCLUDED_DIRS = new Set(['node_modules', 'dist', 'out', '__fixtures__', '__mocks__'])
const SOURCE = /\.(ts|tsx|mts|cts|js|mjs|cjs)$/
// Tests, the helpers only tests import, and declaration files.
const NOT_SOURCE = /(\.test\.[cm]?[jt]sx?|\.test-helper\.[cm]?[jt]sx?|\.d\.[cm]?ts)$/

const FS_SYNC = new Set([
  'accessSync',
  'appendFileSync',
  'chmodSync',
  'chownSync',
  'closeSync',
  'copyFileSync',
  'cpSync',
  'existsSync',
  'fchmodSync',
  'fchownSync',
  'fdatasyncSync',
  'fstatSync',
  'fsyncSync',
  'ftruncateSync',
  'futimesSync',
  'globSync',
  'lchmodSync',
  'lchownSync',
  'linkSync',
  'lstatSync',
  'lutimesSync',
  'mkdirSync',
  'mkdtempSync',
  'openSync',
  'opendirSync',
  'readFileSync',
  'readSync',
  'readdirSync',
  'readlinkSync',
  'readvSync',
  'realpathSync',
  'renameSync',
  'rmSync',
  'rmdirSync',
  'statSync',
  'statfsSync',
  'symlinkSync',
  'truncateSync',
  'unlinkSync',
  'utimesSync',
  'writeFileSync',
  'writeSync',
  'writevSync',
])
const SPAWN_SYNC = new Set(['execSync', 'execFileSync', 'spawnSync'])
const DB_SYNC = new Set(['SyncConnection', 'DatabaseSync'])

/** The families, in the order they are reported, with how a person names them. */
const FAMILIES = {
  fs: 'synchronous file calls',
  spawn: 'synchronous spawns',
  db: 'synchronous database connections',
  setInterval: 'setInterval calls',
}

/** A path as the baseline keys it, on every platform. */
function toPosix(path) {
  return path.replace(/\\/g, '/')
}

function calleeName(callee) {
  if (!callee) return null
  if (callee.type === 'Identifier') return callee.name
  if (callee.type === 'MemberExpression' && !callee.computed) {
    // `fs.realpathSync.native(p)` is the native form of `realpathSync`.
    if (callee.property.name === 'native') return calleeName(callee.object)
    return callee.property.name
  }
  return null
}

function lineOf(source, offset) {
  let line = 1
  for (let i = 0; i < offset && i < source.length; i++) if (source.charCodeAt(i) === 10) line++
  return line
}

/**
 * Every counted call in one file's source: its family, its name and its line.
 * The file name only tells the parser which language the source is in.
 */
export function scanSource(file, source) {
  const { program } = parseSync(file, source)
  const found = []
  const add = (family, name, start) => found.push({ family, name, line: lineOf(source, start) })
  new Visitor({
    CallExpression(node) {
      const name = calleeName(node.callee)
      if (!name) return
      if (FS_SYNC.has(name)) add('fs', name, node.start)
      else if (SPAWN_SYNC.has(name)) add('spawn', name, node.start)
      else if (name === 'setInterval') add('setInterval', name, node.start)
    },
    NewExpression(node) {
      const name = calleeName(node.callee)
      if (name && DB_SYNC.has(name)) add('db', name, node.start)
    },
  }).visit(program)
  return found
}

/** Each family's count from a list of found calls, leaving out the families at zero. */
export function countCalls(found) {
  const counts = {}
  for (const hit of found) counts[hit.family] = (counts[hit.family] ?? 0) + 1
  return Object.fromEntries(
    Object.keys(FAMILIES)
      .filter((f) => counts[f])
      .map((f) => [f, counts[f]]),
  )
}

/**
 * What differs between the counts and the baseline, each keyed by file and
 * then by family. Empty when the check passes. `over` is a count above its
 * baseline (a file that is not in the baseline has a baseline of zero), and
 * `under` is a count that has fallen and is not yet locked in.
 */
export function compareBaseline(counts, baseline) {
  const problems = []
  const files = new Set([...Object.keys(counts), ...Object.keys(baseline)])
  for (const file of [...files].sort()) {
    for (const family of Object.keys(FAMILIES)) {
      const count = counts[file]?.[family] ?? 0
      const allowed = baseline[file]?.[family] ?? 0
      if (count > allowed) problems.push({ kind: 'over', file, family, count, allowed })
      else if (count < allowed) problems.push({ kind: 'under', file, family, count, allowed })
    }
  }
  return problems
}

function walkFiles(path) {
  const out = []
  for (const entry of readdirSync(join(repoRoot, path), { withFileTypes: true })) {
    const child = toPosix(join(path, entry.name))
    if (entry.isDirectory()) {
      if (!EXCLUDED_DIRS.has(entry.name)) out.push(...walkFiles(child))
    } else if (SOURCE.test(entry.name) && !NOT_SOURCE.test(entry.name)) {
      out.push(child)
    }
  }
  return out
}

function scanAll() {
  const calls = {}
  for (const file of ROOTS.flatMap(walkFiles).sort()) {
    const found = scanSource(file, readFileSync(join(repoRoot, file), 'utf8'))
    if (found.length > 0) calls[file] = found
  }
  return calls
}

function totals(counts) {
  const sum = {}
  for (const family of Object.keys(FAMILIES))
    sum[family] = Object.values(counts).reduce((n, byFamily) => n + (byFamily[family] ?? 0), 0)
  return sum
}

function describeTotals(counts) {
  const sum = totals(counts)
  return Object.entries(FAMILIES)
    .map(([family, words]) => `${sum[family]} ${words}`)
    .join(', ')
}

function main() {
  const started = performance.now()
  const calls = scanAll()
  const counts = Object.fromEntries(Object.entries(calls).map(([file, found]) => [file, countCalls(found)]))

  if (process.argv.includes('--write-baseline')) {
    writeFileSync(join(repoRoot, BASELINE), JSON.stringify(counts, null, 2) + '\n')
    console.log(`wrote ${BASELINE}: ${describeTotals(counts)}, in ${Object.keys(counts).length} files.`)
    return
  }

  if (process.argv.includes('--check')) {
    let baseline = {}
    try {
      baseline = JSON.parse(readFileSync(join(repoRoot, BASELINE), 'utf8'))
    } catch {
      baseline = {}
    }
    const problems = compareBaseline(counts, baseline)
    const ms = Math.round(performance.now() - started)
    if (problems.length === 0) {
      console.log(`report-sync-calls: no new synchronous calls (${describeTotals(counts)}; ${ms} ms).`)
      return
    }
    for (const problem of problems) {
      const words = FAMILIES[problem.family]
      if (problem.kind === 'over') {
        for (const hit of (calls[problem.file] ?? []).filter((h) => h.family === problem.family))
          console.error(`${problem.file}:${hit.line}  ${hit.name}`)
        console.error(
          `  ${problem.file}: ${problem.count} ${words}, baseline ${problem.allowed}. ` +
            'Use the asynchronous form. If this one has to block, run ' +
            '`npm run report:sync-calls -- --write-baseline` and say why in the pull request.\n',
        )
      } else {
        console.error(
          `  ${problem.file}: ${problem.count} ${words}, baseline ${problem.allowed}. ` +
            'Run `npm run report:sync-calls -- --write-baseline` to lock the lower count in.',
        )
      }
    }
    console.error('\nreport-sync-calls: the counts in scripts/report-sync-calls-baseline.json may only fall.')
    process.exitCode = 1
    return
  }

  if (process.argv.includes('--json')) {
    process.stdout.write(JSON.stringify(calls, null, 2) + '\n')
    return
  }

  const size = (byFamily) => Object.values(byFamily).reduce((n, c) => n + c, 0)
  const rows = Object.entries(counts).sort(([a, x], [b, y]) => size(y) - size(x) || a.localeCompare(b))
  console.log(`${describeTotals(counts)}, in ${rows.length} files.\n`)
  for (const [file, byFamily] of rows)
    console.log(
      `${String(size(byFamily)).padStart(4)}  ${file}  ` +
        Object.entries(byFamily)
          .map(([family, n]) => `${family} ${n}`)
          .join(', '),
    )
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) main()
