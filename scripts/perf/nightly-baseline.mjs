#!/usr/bin/env node
// Which commit the nightly performance run compares tonight with.
//
//   node scripts/perf/nightly-baseline.mjs --tonight <sha> --repository <owner/name>
//        [--run <id of the current run>] [--output <file>]
//
// It is the commit of the newest earlier run on main that measured, whatever
// that run's result was. A run measured when its figures hold a launch size,
// which shows that its commit builds, and the memory of an idle app, which
// shows that the app starts under the harness. A failed run has to count: the
// comparison itself can be what failed. If only a successful run counted, a
// baseline that the harness can no longer launch would fail every later night
// and would never be replaced.
//
// When no earlier run measured, there is nothing to compare with. The script
// says so as the reason to skip the timings, and tonight still records its own
// figures, so tomorrow has a commit to compare with.

import { execFileSync } from 'node:child_process'
import { appendFileSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

const WORKFLOW = 'nightly-performance.yml'
// How many earlier runs are looked at, newest first. The figures are kept for
// 90 days, so a run that is older than this has little to offer.
const RUNS = 50

/** Whether a run's figures (its nightly.json) show that its app was built and started. */
export function measured(figures) {
  const launchSize = figures?.counts?.some((count) => count.name.startsWith('launch.')) ?? false
  return launchSize && (figures.memory?.rows?.length ?? 0) > 0
}

/**
 * The commit to compare tonight with, or the reason that there is none. `runs`
 * are the finished runs on main, newest first. `figuresOf` reads one run's
 * figures, or null when it kept none, and `inHistory` says whether a commit is
 * still in the history of tonight's.
 */
export function chooseBaseline({ tonight, runs, figuresOf, inHistory }) {
  const run = runs.find((each) => inHistory(each.sha) && measured(figuresOf(each)))
  if (!run) {
    return {
      lastNight: '',
      skipTimings:
        'no earlier nightly run measured a commit that is still on main, so there is nothing to compare with.',
    }
  }
  return {
    lastNight: run.sha,
    skipTimings:
      run.sha === tonight
        ? `the last run that measured was on the same commit, ${tonight}, so there is nothing new to compare.`
        : '',
  }
}

function gh(args) {
  return execFileSync('gh', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] })
}

function finishedRuns(repository, currentRun) {
  const query = `branch=main&status=completed&per_page=${RUNS}`
  const { workflow_runs: runs } = JSON.parse(
    gh(['api', `repos/${repository}/actions/workflows/${WORKFLOW}/runs?${query}`]),
  )
  return runs.filter((run) => String(run.id) !== currentRun).map((run) => ({ id: String(run.id), sha: run.head_sha }))
}

function readFigures(repository, run) {
  const name = `nightly-performance-${run.sha}`
  const { artifacts } = JSON.parse(gh(['api', `repos/${repository}/actions/runs/${run.id}/artifacts`]))
  if (!artifacts.some((artifact) => artifact.name === name && !artifact.expired)) return null
  const folder = mkdtempSync(join(tmpdir(), 'nightly-baseline-'))
  try {
    gh(['run', 'download', run.id, '--repo', repository, '--name', name, '--dir', folder])
    return JSON.parse(readFileSync(join(folder, 'nightly.json'), 'utf8'))
  } catch (error) {
    // A calibration run keeps its timings and writes no report.
    if (error.code === 'ENOENT') return null
    throw error
  } finally {
    rmSync(folder, { recursive: true, force: true })
  }
}

function isInHistory(sha, tonight) {
  try {
    execFileSync('git', ['merge-base', '--is-ancestor', sha, tonight], { stdio: 'ignore' })
    return true
  } catch {
    return false
  }
}

function main(argv) {
  const args = {}
  for (let i = 0; i < argv.length; i += 2) args[argv[i].replace(/^--/, '')] = argv[i + 1]
  if (!args.tonight || !args.repository) {
    console.error('[nightly-baseline] --tonight and --repository are needed')
    process.exit(2)
  }
  const { lastNight, skipTimings } = chooseBaseline({
    tonight: args.tonight,
    runs: finishedRuns(args.repository, args.run),
    figuresOf: (run) => readFigures(args.repository, run),
    inHistory: (sha) => isInHistory(sha, args.tonight),
  })
  console.log(
    skipTimings
      ? `[nightly-baseline] The timings are skipped: ${skipTimings}`
      : `[nightly-baseline] Tonight is compared with ${lastNight}, which the last run that measured was on.`,
  )
  if (args.output) appendFileSync(args.output, `last_night=${lastNight}\nskip_timings=${skipTimings}\n`)
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main(process.argv.slice(2))
