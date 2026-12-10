#!/usr/bin/env node
// The report of the nightly performance run (.github/workflows/nightly-performance.yml).
// It reads the metrics files that the measuring steps wrote, decides whether
// tonight is clean, a regression or incomplete, writes a Markdown table to the
// job summary, writes everything that it read to one JSON file for the run's
// artifact, and opens, updates or closes the issue that tracks a problem.
//
//   node scripts/perf/nightly-report.mjs --tonight <sha> [--last-night <sha>]
//        [--launch-size <file>] [--wire <file>] [--memory <file>] [--ab <dir>] [--skip-timings <reason>]
//        [--out <file>] [--summary <file>] [--repository <owner/name>] [--run-url <url>]
//        [--dry-run] [--open-issue <number>]
//   node scripts/perf/nightly-report.mjs --calibrate --tonight <sha> --ab <dir> [--summary <file>]
//
// Tonight is a regression when a count is above its ceiling, or when tonight's
// side of the A/B comparison failed the typeable suite's handoff check (a lost
// keystroke, or a box and a panel that do not match). Both are certain: a
// count is the same on every run, and a check that fails has failed. A timing
// that the comparison of last night's commit (side A) against tonight's
// (side B) calls slower is a regression too. The hosted runner is noisy, so
// the comparison uses NIGHTLY_THRESHOLD below, which comes from calibration
// runs. With TIMINGS_CALIBRATED off, a slower timing goes to the job summary
// only: it opens no issue and adds no comment.
//
// The memory of an idle app (scripts/measure-memory.mjs) is measured on
// tonight's commit alone and only reported: it has no ceiling yet, and one
// launch on each side would be too few to compare.
//
// Tonight is incomplete when a measuring step left no metrics file, left one
// that cannot be read, or left a file with no figures in it, when a suite of
// the comparison has no timings on one side, or when a timing that last
// night's side has is missing from tonight's. An incomplete run is never
// reported as a pass: the issue is opened or updated with what is missing,
// and the script exits 1 so that the run fails as well.
//
// A regression alone exits 0. The run did its work, and the issue is how it is
// reported. The timings compare one night with the next, so a slowdown is
// reported on the night that it lands and not again. A count stays above its
// ceiling until it is brought down or the ceiling is raised on purpose.
//
// `--calibrate` reads a comparison of tonight's commit against itself and
// writes only the spread to the job summary: every metric that it calls slower
// or faster is a misfire, and the largest difference on each metric is what a
// floor has to sit above. It opens no issue.
//
// `--dry-run` prints the summary and the issue that it would open, comment on
// or close, and calls nothing. It assumes that no issue is open unless
// `--open-issue` gives the number of one.

import { execFileSync } from 'node:child_process'
import { appendFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

import { compareFiles, readMetricsFile } from './compare.mjs'

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..')
export const ISSUE_TITLE = 'Nightly performance check found a problem'
export const ISSUE_LABEL = 'performance'
// Whether a slower timing is a regression that opens an issue. It is on
// because the threshold below comes from calibration runs on the hosted
// runner.
export const TIMINGS_CALIBRATED = true
// How much slower a timing has to be on the hosted runner before it counts.
// Three runs of one commit against itself differed by up to 28 percent on the
// time to the app, and one of them called a difference of 17.7 percent real,
// so the nightly comparison asks for more than the 10 percent that suits a
// comparison on one quiet machine. A slowdown smaller than this goes unseen
// here, and is what `npm run measure:ab` on one machine is for.
export const NIGHTLY_THRESHOLD = 0.35

const DEFAULT_CEILINGS = {
  launch: join(ROOT, 'scripts/perf/launch-size-ceilings.json'),
  wire: join(ROOT, 'tests/measure/wire-ceilings.json'),
}

const COUNT_SOURCES = [
  { key: 'launch', name: 'launch size', command: 'npm run measure:launch-size' },
  { key: 'wire', name: 'wire', command: 'npm run measure:wire' },
]

/**
 * The ceilings in either file shape: the launch-size file maps a name to a
 * number, and the wire file keeps `{ ceilings: { <name>: { value, unit } } }`.
 */
export function normaliseCeilings(data) {
  const source = data && typeof data === 'object' && data.ceilings ? data.ceilings : (data ?? {})
  const ceilings = {}
  for (const [name, entry] of Object.entries(source)) {
    const value = typeof entry === 'number' ? entry : entry?.value
    if (typeof value === 'number') ceilings[name] = value
  }
  return ceilings
}

/** Reads a metrics file, or returns the reason that it cannot be used. */
export function loadMetrics(path) {
  if (!path) return { error: 'no file was given' }
  if (!existsSync(path)) return { error: `${path} was not written` }
  try {
    return { file: readMetricsFile(path) }
  } catch (error) {
    return { error: error.message }
  }
}

/** Every count in one metrics file against its ceiling. */
export function checkCounts(file, ceilings) {
  return Object.entries(file.metrics).map(([name, { value, unit }]) => {
    const ceiling = ceilings[name] ?? null
    return { name, unit, value, ceiling, over: ceiling === null || value > ceiling }
  })
}

/**
 * Everything that tonight measured, judged. `inputs` holds what was read:
 * `counts.<key>` is a loaded metrics file (or its error) with its ceilings,
 * `memory` is the loaded memory file (or its error), left out when memory was
 * not part of the run, `ab` is the pair of comparison files (or an error), and
 * `skipTimings` is the reason that the comparison did not run, when it was
 * skipped on purpose.
 */
export function judge({
  tonight,
  lastNight = null,
  counts,
  memory,
  ab,
  skipTimings = null,
  timingsCalibrated = TIMINGS_CALIBRATED,
}) {
  const problems = []
  const countRows = []
  for (const { key, name, command } of COUNT_SOURCES) {
    const loaded = counts[key]
    if (!loaded || loaded.error) {
      problems.push(`The ${name} figures are missing: ${loaded?.error ?? 'the step did not run'}. Run \`${command}\`.`)
      continue
    }
    const rows = checkCounts(loaded.file, loaded.ceilings)
    if (rows.length === 0) problems.push(`The ${name} figures file holds no figures.`)
    countRows.push(...rows)
  }

  let memoryReport = null
  if (memory !== undefined) {
    if (!memory || memory.error) {
      problems.push(
        `The memory figures are missing: ${memory?.error ?? 'the step did not run'}. Run \`npm run measure:memory\`.`,
      )
    } else {
      const rows = Object.entries(memory.file.metrics).map(([name, { value, unit }]) => ({ name, value, unit }))
      if (rows.length === 0) problems.push('The memory figures file holds no figures.')
      memoryReport = { idleSeconds: memory.file.memory?.idleSeconds ?? null, rows }
    }
  }

  let timings = null
  let failedChecks = []
  if (skipTimings) {
    timings = { skipped: skipTimings, results: [] }
  } else if (!ab || ab.error) {
    problems.push(`The timings are missing: ${ab?.error ?? 'the comparison did not run'}.`)
  } else {
    problems.push(...timingProblems(ab, ['A (last night)', 'B (tonight)']))
    for (const name of Object.keys(ab.a.metrics)) {
      if (!ab.b.metrics[name])
        problems.push(`The timing ${name} was measured on last night's commit but not on tonight's.`)
    }
    failedChecks = ab.b.ab?.failures ?? []
    timings = {
      skipped: null,
      results: compareFiles(ab.a, ab.b, { threshold: NIGHTLY_THRESHOLD }),
      rounds: ab.a.ab?.rounds ?? null,
    }
  }

  const overCounts = countRows.filter((row) => row.over)
  const slower = timings ? timings.results.filter((result) => result.verdict === 'slower') : []
  let status = 'clean'
  if (problems.length > 0) status = 'incomplete'
  else if (overCounts.length > 0 || failedChecks.length > 0 || (timingsCalibrated && slower.length > 0))
    status = 'regression'
  else if (slower.length > 0) status = 'possible regression'
  return {
    status,
    tonight,
    lastNight,
    problems,
    counts: countRows,
    overCounts,
    memory: memoryReport,
    failedChecks,
    timings,
    slower,
    timingsCalibrated,
  }
}

/** What is missing from a pair of comparison files, in words. */
export function timingProblems(ab, labels) {
  const problems = []
  const suites = ab.a.ab?.suite ?? []
  if (suites.length === 0) problems.push('The comparison files do not say which suites they ran.')
  for (const [index, file] of [ab.a, ab.b].entries()) {
    for (const suite of suites) {
      const timings = Object.keys(file.metrics).filter((name) => name.startsWith(`${suite}.`))
      if (timings.length === 0) problems.push(`The ${suite} suite produced no timings on side ${labels[index]}.`)
    }
  }
  return problems
}

// --- Words ---------------------------------------------------------------

function short(sha) {
  return sha ? sha.slice(0, 7) : 'unknown'
}

function number(value) {
  if (value === null || value === undefined) return '-'
  const rounded = Math.round(value * 10) / 10
  return rounded.toLocaleString('en-US')
}

function amount(value, unit) {
  return value === null || value === undefined ? 'none' : `${number(value)} ${unit ?? ''}`.trim()
}

function signed(value, unit) {
  if (value === null || value === undefined) return '-'
  return `${value > 0 ? '+' : ''}${amount(value, unit)}`
}

export function compareLink({ serverUrl = 'https://github.com', repository, lastNight, tonight }) {
  if (!repository || !lastNight || !tonight) return null
  return `${serverUrl}/${repository}/compare/${lastNight}...${tonight}`
}

const HEADINGS = {
  clean: 'Nightly performance: clean',
  'possible regression': 'Nightly performance: POSSIBLE REGRESSION in the timings',
  regression: 'Nightly performance: REGRESSION',
  incomplete: 'Nightly performance: INCOMPLETE',
}

const UNCALIBRATED_NOTE =
  "The comparison's floors have not yet been set from calibration runs on the hosted runner, " +
  'so a timing called slower here is possible, not certain, and it is reported here only, not in the issue.'

function failedCheck(failure) {
  const round = failure.round === 'warm-up' ? 'in the warm-up' : `in round ${failure.round}`
  return `The ${failure.suite} suite's check failed on tonight's commit ${round}: ${failure.message}`
}

function timingVerdict(result, calibrated) {
  return result.verdict === 'slower' && !calibrated ? 'possibly slower' : result.verdict
}

function percent(relative) {
  return relative === null ? '' : ` (${relative > 0 ? '+' : ''}${(relative * 100).toFixed(1)}%)`
}

/** The job summary: what tonight measured, as Markdown tables. */
export function summaryMarkdown(report, context = {}) {
  const link = compareLink({ ...context, lastNight: report.lastNight, tonight: report.tonight })
  const lines = [`## ${HEADINGS[report.status]}`, '']
  if (report.lastNight && link) {
    lines.push(
      `Tonight's commit ${short(report.tonight)} against last night's ${short(report.lastNight)}: [${short(report.lastNight)}...${short(report.tonight)}](${link}).`,
    )
  } else {
    lines.push(`Tonight's commit is ${short(report.tonight)}.`)
  }
  lines.push('')
  if (report.problems.length > 0) {
    lines.push('This run did not do all of its work, so it cannot be read as a pass:', '')
    for (const problem of report.problems) lines.push(`- ${problem}`)
    lines.push('')
  }
  if (report.failedChecks.length > 0) {
    lines.push('Checks that failed. These are certain:', '')
    for (const failure of report.failedChecks) lines.push(`- ${failedCheck(failure)}`)
    lines.push('')
  }

  if (report.counts.length > 0) {
    lines.push('| Count | Ceiling | Tonight | Verdict |', '|---|---:|---:|---|')
    for (const row of report.counts) {
      const verdict = row.ceiling === null ? 'has no ceiling' : row.over ? 'above its ceiling' : 'within its ceiling'
      lines.push(`| ${row.name} | ${amount(row.ceiling, row.unit)} | ${amount(row.value, row.unit)} | ${verdict} |`)
    }
    lines.push('')
  }

  if (report.memory && report.memory.rows.length > 0) {
    const idle = report.memory.idleSeconds === null ? '' : ` after ${report.memory.idleSeconds} idle seconds`
    lines.push(`| Memory${idle} | Tonight |`, '|---|---:|')
    for (const row of report.memory.rows) lines.push(`| ${row.name} | ${amount(row.value, row.unit)} |`)
    lines.push('')
  }

  if (report.timings?.skipped) {
    lines.push(`The timings were not compared: ${report.timings.skipped}`, '')
  } else if (report.timings && report.timings.results.length > 0) {
    const rounds = report.timings.rounds ? ` over ${report.timings.rounds} rounds` : ''
    lines.push(
      `Medians${rounds}, last night's commit against tonight's on the same runner.`,
      '',
      '| Timing | Last night | Tonight | Change | Verdict |',
      '|---|---:|---:|---:|---|',
    )
    for (const result of report.timings.results) {
      lines.push(
        `| ${result.name} | ${amount(result.medianA, result.unit)} | ${amount(result.medianB, result.unit)} | ` +
          `${signed(result.difference, result.unit)}${percent(result.relative)} | ` +
          `${timingVerdict(result, report.timingsCalibrated)} |`,
      )
    }
    lines.push('')
    if (!report.timingsCalibrated) lines.push(UNCALIBRATED_NOTE, '')
  }
  if (context.runUrl) lines.push(`The run: ${context.runUrl}`, '')
  return lines.join('\n')
}

/** The text of an issue or a comment about a regression or an incomplete run. */
export function issueBody(report, context = {}) {
  const link = compareLink({ ...context, lastNight: report.lastNight, tonight: report.tonight })
  const lines = []
  if (report.status === 'incomplete') {
    lines.push(
      `The nightly performance run on ${short(report.tonight)} is INCOMPLETE. It did not do all of its work:`,
      '',
    )
    for (const problem of report.problems) lines.push(`- ${problem}`)
    lines.push('')
  } else {
    lines.push(`The nightly performance run found a regression on ${short(report.tonight)}.`, '')
  }
  if (report.failedChecks.length > 0) {
    lines.push('Checks that failed. These are certain:', '')
    for (const failure of report.failedChecks) lines.push(`- ${failedCheck(failure)}`)
    lines.push('')
  }
  if (report.overCounts.length > 0) {
    lines.push('Counts above their ceilings. These are certain, because a count is the same on every run:', '')
    for (const row of report.overCounts) {
      lines.push(
        row.ceiling === null
          ? `- ${row.name} is ${amount(row.value, row.unit)} and has no ceiling.`
          : `- ${row.name} went above its ceiling of ${amount(row.ceiling, row.unit)}: it is ${amount(row.value, row.unit)} tonight.`,
      )
    }
    lines.push('')
  }
  // With timings switched off, a possibly slower timing is left to the job summary.
  if (report.timingsCalibrated && report.slower.length > 0) {
    lines.push('Timings that the comparison called slower:', '')
    for (const result of report.slower) {
      lines.push(
        `- ${result.name} is slower: ${amount(result.medianA, result.unit)} last night and ` +
          `${amount(result.medianB, result.unit)} tonight (${signed(result.difference, result.unit)}).`,
      )
    }
    lines.push('')
  }
  if (link) lines.push(`The commits in range: ${link}`)
  else if (!report.lastNight) lines.push('There was no earlier commit to compare with.')
  if (context.runUrl) lines.push(`The run, with its summary and its figures: ${context.runUrl}`)
  return lines.join('\n')
}

export function closeBody(report, context = {}) {
  const lines = [
    report.status === 'clean'
      ? `The nightly performance run on ${short(report.tonight)} was clean: every count is within its ceiling, ` +
        'every check passed, and no timing was slower than the night before.'
      : `The nightly performance run on ${short(report.tonight)} found nothing certain: every count is within its ` +
        "ceiling and every check passed. Some timings may be slower, and they are in the run's summary.",
    '',
    'The timings compare one night with the next, so a slowdown that was reported here is not reported again ' +
      'on later nights, whether or not it was fixed.',
  ]
  if (context.runUrl) lines.push('', `The run: ${context.runUrl}`)
  return lines.join('\n')
}

/**
 * What to do with the tracking issue, given tonight's report and the number of
 * the open issue, if there is one.
 */
export function issuePlan(report, openIssue, context = {}) {
  if (report.status === 'clean' || report.status === 'possible regression') {
    return openIssue ? { action: 'close', issue: openIssue, body: closeBody(report, context) } : { action: 'none' }
  }
  const body = issueBody(report, context)
  return openIssue
    ? { action: 'comment', issue: openIssue, body }
    : { action: 'open', title: ISSUE_TITLE, label: ISSUE_LABEL, body }
}

/**
 * A comparison of one commit against itself, as Markdown. Every metric should
 * read `same`; the largest difference that calibration nights show on a metric
 * is what its floor in compare.mjs has to sit above.
 */
export function calibrationMarkdown(ab) {
  const problems = ab.error ? [`The timings are missing: ${ab.error}.`] : timingProblems(ab, ['A', 'B'])
  const lines = ['## Nightly performance: calibration', '']
  if (problems.length > 0) {
    lines.push('INCOMPLETE. This calibration did not do all of its work:', '')
    for (const problem of problems) lines.push(`- ${problem}`)
    return { complete: false, misfires: [], markdown: `${lines.join('\n')}\n` }
  }
  const results = compareFiles(ab.a, ab.b, { threshold: NIGHTLY_THRESHOLD })
  const misfires = results.filter((result) => result.verdict === 'slower' || result.verdict === 'faster')
  const spread = (values) => (values.length ? `${number(Math.min(...values))} to ${number(Math.max(...values))}` : '-')
  const samplesA = ab.a.samples ?? {}
  const samplesB = ab.b.samples ?? {}
  lines.push(
    `Tonight's commit against itself, over ${ab.a.ab?.rounds ?? 'an unknown number of'} rounds. ` +
      `${misfires.length} of ${results.length} metrics were called slower or faster, and each of those is a misfire.`,
    '',
    '| Timing | Median A | Median B | B minus A | 95% interval | Samples A | Samples B | Floor | Verdict |',
    '|---|---:|---:|---:|---:|---:|---:|---:|---|',
  )
  for (const result of results) {
    const interval = result.interval
      ? `${signed(result.interval[0], result.unit)} to ${signed(result.interval[1], result.unit)}`
      : '-'
    lines.push(
      `| ${result.name} | ${amount(result.medianA, result.unit)} | ${amount(result.medianB, result.unit)} | ` +
        `${signed(result.difference, result.unit)}${percent(result.relative)} | ${interval} | ` +
        `${spread(samplesA[result.name] ?? [])} | ${spread(samplesB[result.name] ?? [])} | ` +
        `${amount(result.floor, result.unit)} | ${result.verdict} |`,
    )
  }
  lines.push(
    '',
    'A floor in scripts/perf/compare.mjs should sit above the largest B minus A that a metric shows over several of these nights.',
  )
  return { complete: true, misfires, markdown: `${lines.join('\n')}\n` }
}

// --- The command ---------------------------------------------------------

function fail(message) {
  console.error(`[nightly-report] ${message}`)
  process.exit(2)
}

function parseArgs(argv) {
  const parsed = {
    tonight: null,
    lastNight: null,
    launchSize: null,
    wire: null,
    memory: null,
    ab: null,
    skipTimings: null,
    out: null,
    summary: process.env.GITHUB_STEP_SUMMARY || null,
    repository: process.env.GITHUB_REPOSITORY || null,
    serverUrl: process.env.GITHUB_SERVER_URL || 'https://github.com',
    runUrl: null,
    launchCeilings: DEFAULT_CEILINGS.launch,
    wireCeilings: DEFAULT_CEILINGS.wire,
    dryRun: false,
    calibrate: false,
    openIssue: null,
  }
  const options = {
    '--tonight': 'tonight',
    '--last-night': 'lastNight',
    '--launch-size': 'launchSize',
    '--wire': 'wire',
    '--memory': 'memory',
    '--ab': 'ab',
    '--skip-timings': 'skipTimings',
    '--out': 'out',
    '--summary': 'summary',
    '--repository': 'repository',
    '--run-url': 'runUrl',
    '--launch-size-ceilings': 'launchCeilings',
    '--wire-ceilings': 'wireCeilings',
    '--open-issue': 'openIssue',
  }
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i]
    if (arg === '--dry-run') parsed.dryRun = true
    else if (arg === '--calibrate') parsed.calibrate = true
    else if (options[arg]) {
      const value = argv[++i]
      if (value === undefined) fail(`${arg} needs a value`)
      parsed[options[arg]] = value
    } else fail(`unknown argument: ${arg}`)
  }
  if (!parsed.tonight) fail('--tonight needs the commit that was measured tonight')
  // An empty value from the workflow means that there is no such commit.
  parsed.lastNight ||= null
  parsed.skipTimings ||= null
  return parsed
}

function loadCounts(path, ceilingsPath) {
  const loaded = loadMetrics(path)
  if (loaded.error) return loaded
  try {
    return { ...loaded, ceilings: normaliseCeilings(JSON.parse(readFileSync(ceilingsPath, 'utf8'))) }
  } catch (error) {
    return { error: `the ceilings in ${ceilingsPath} cannot be read: ${error.message}` }
  }
}

function loadAb(dir) {
  if (!dir) return { error: 'no comparison folder was given' }
  const a = loadMetrics(join(dir, 'a.json'))
  if (a.error) return a
  const b = loadMetrics(join(dir, 'b.json'))
  if (b.error) return b
  return { a: a.file, b: b.file }
}

function gh(args, input) {
  return execFileSync('gh', args, { encoding: 'utf8', input, stdio: ['pipe', 'pipe', 'inherit'] }).trim()
}

function findOpenIssue(repository) {
  const found = JSON.parse(
    gh([
      'issue',
      'list',
      '--repo',
      repository,
      '--label',
      ISSUE_LABEL,
      '--state',
      'open',
      '--json',
      'number,title',
      '--limit',
      '100',
    ]),
  )
  return found.find((issue) => issue.title === ISSUE_TITLE)?.number ?? null
}

function ensureLabel(repository) {
  try {
    gh(['api', `repos/${repository}/labels/${ISSUE_LABEL}`, '--silent'])
  } catch {
    gh([
      'label',
      'create',
      ISSUE_LABEL,
      '--repo',
      repository,
      '--color',
      'd93f0b',
      '--description',
      'Found by the nightly performance run',
    ])
  }
}

function carryOut(plan, repository) {
  if (plan.action === 'none') return
  if (plan.action === 'open') {
    ensureLabel(repository)
    const url = gh(
      ['issue', 'create', '--repo', repository, '--title', plan.title, '--label', plan.label, '--body-file', '-'],
      plan.body,
    )
    console.log(`[nightly-report] opened ${url}`)
  } else if (plan.action === 'comment') {
    gh(['issue', 'comment', String(plan.issue), '--repo', repository, '--body-file', '-'], plan.body)
    console.log(`[nightly-report] commented on issue ${plan.issue}`)
  } else if (plan.action === 'close') {
    gh(['issue', 'comment', String(plan.issue), '--repo', repository, '--body-file', '-'], plan.body)
    gh(['issue', 'close', String(plan.issue), '--repo', repository])
    console.log(`[nightly-report] closed issue ${plan.issue}`)
  }
}

function describePlan(plan) {
  if (plan.action === 'none') return 'No issue is open and tonight found nothing certain, so nothing would be posted.'
  if (plan.action === 'open') return `Would open an issue titled "${plan.title}", labelled ${plan.label}, saying:`
  if (plan.action === 'comment') return `Would comment on issue ${plan.issue}, saying:`
  return `Would comment on issue ${plan.issue} and close it, saying:`
}

function writeSummary(args, markdown) {
  if (args.summary && !args.dryRun) appendFileSync(args.summary, `${markdown}\n`)
  else console.log(markdown)
}

function calibrate(args) {
  const { complete, misfires, markdown } = calibrationMarkdown(loadAb(args.ab))
  writeSummary(args, markdown)
  console.log(
    complete
      ? `[nightly-report] calibration: ${misfires.length} misfire(s).`
      : '[nightly-report] the calibration is incomplete.',
  )
  if (!complete) process.exitCode = 1
}

function main(argv) {
  const args = parseArgs(argv)
  if (args.calibrate) return calibrate(args)
  const report = judge({
    tonight: args.tonight,
    lastNight: args.lastNight,
    counts: {
      launch: loadCounts(args.launchSize, args.launchCeilings),
      wire: loadCounts(args.wire, args.wireCeilings),
    },
    memory: loadMetrics(args.memory),
    ab: args.skipTimings ? null : loadAb(args.ab),
    skipTimings: args.skipTimings,
  })
  const context = { repository: args.repository, serverUrl: args.serverUrl, runUrl: args.runUrl }
  const summary = summaryMarkdown(report, context)

  if (args.out) {
    writeFileSync(args.out, `${JSON.stringify({ schema: 1, ...report }, null, 2)}\n`)
    console.log(`[nightly-report] wrote ${args.out}`)
  }

  if (args.dryRun) {
    const plan = issuePlan(report, args.openIssue ? Number(args.openIssue) : null, context)
    console.log(summary)
    console.log('---')
    console.log(describePlan(plan))
    if (plan.body) console.log(`\n${plan.body}`)
  } else {
    writeSummary(args, summary)
    if (!args.repository) fail('--repository (or GITHUB_REPOSITORY) names the repository for the issue')
    carryOut(issuePlan(report, findOpenIssue(args.repository), context), args.repository)
  }

  console.log(`[nightly-report] tonight is ${report.status}.`)
  if (report.status === 'incomplete') process.exitCode = 1
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main(process.argv.slice(2))
