#!/usr/bin/env node
// What changed between two walks of the app's screens (run.mjs), as a page of
// the changed screens alone, before beside after.
//
//   npm run screens -- --app ../before-checkout --passes 2 --out ../before
//   npm run screens -- --app ../after-checkout --passes 2 --out ../after
//   npm run screens:compare -- ../before ../after --out ../changes
//
// Two things are compared for every screen: its pictures, and its
// accessibility tree, which says in words what came, went or was renamed.
//
// What differs between two passes over one build is noise, such as a clock or
// a made-up name, so it is left out: a pixel counts as changed only outside
// what moved between the passes, and a line of the tree only when every pass
// of one side has it and no pass of the other does. With one pass a side,
// nothing is left out.
//
// Every screen gets one verdict:
//   broken     it worked before and its steps fail now, or it now puts an
//              error in the console that it did not before
//   not-run    its steps fail on both sides, so nothing was learnt about it.
//              The steps in screens/ need mending, or the walk went wrong
//   changed    its picture or its tree differs
//   unsteady   too much of its picture moves between two passes to compare
//   new        only the after side has it, or could reach it
//   gone       only the before side has it
//   skipped    it needs something that this machine lacks
//   same
//
// It writes under `--out`: index.html, compare.json, summary.md, and the
// pictures of the screens that are not the same. A changed screen is not a
// fault, so the exit code is 1 only for a screen that is broken or was not
// run. To have an agent look at the changes, point it at compare.json: every
// changed screen names its pictures there.

import {
  appendFileSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

import pixelmatch from 'pixelmatch'
import { PNG } from 'pngjs'

/** How different two colours have to be to count, from 0 to 1. */
const COLOUR_THRESHOLD = 0.1
/** Fewer changed pixels than this in a picture are drawing differences, not a change. */
const MIN_CHANGED_PIXELS = 12
/** How far around a pixel that moves between passes nothing is compared. */
const NOISE_REACH = 3
/** A picture that moves over more of itself than this between passes cannot be compared. */
const MAX_NOISE = 0.25

/**
 * The passes of one side, each a map of its screens. A walk that was split
 * (`--shard`) has a folder for each part, and their screens are put together.
 */
function loadSide(dir) {
  const folders = [dir, ...readdirSync(dir).map((name) => join(dir, name))].filter((at) => statSync(at).isDirectory())
  const passes = new Map()
  for (const folder of folders) {
    for (const name of readdirSync(folder).sort()) {
      const at = join(folder, name)
      if (!/^pass-\d+$/.test(name) || !existsSync(join(at, 'results.json'))) continue
      if (!passes.has(name)) passes.set(name, new Map())
      const run = JSON.parse(readFileSync(join(at, 'results.json'), 'utf8'))
      for (const screen of run.screens) passes.get(name).set(screen.name, { at, screen })
    }
  }
  if (!passes.size) throw new Error(`${dir} holds no finished pass of a walk`)
  return [...passes.values()]
}

/** 1 for each pixel that differs, or null when the pictures are not the same size. */
function differingPixels(a, b) {
  if (a.width !== b.width || a.height !== b.height) return null
  const mask = new Uint8Array(a.width * a.height)
  if (a.data.equals(b.data)) return mask
  const drawn = new Uint8Array(a.data.length)
  pixelmatch(a.data, b.data, drawn, a.width, a.height, { threshold: COLOUR_THRESHOLD, diffMask: true })
  for (let i = 0; i < mask.length; i += 1) mask[i] = drawn[i * 4 + 3] ? 1 : 0
  return mask
}

function spread(mask, width, height, reach) {
  const wide = new Uint8Array(mask.length)
  for (let i = 0; i < mask.length; i += 1) {
    if (!mask[i]) continue
    const x = i % width
    const y = (i - x) / width
    for (let ny = Math.max(0, y - reach); ny <= Math.min(height - 1, y + reach); ny += 1)
      wide.fill(1, ny * width + Math.max(0, x - reach), ny * width + Math.min(width - 1, x + reach) + 1)
  }
  return wide
}

/**
 * Compares one picture. `before` and `after` hold the PNGs of each pass.
 * Returns the number of changed pixels and the box they are in (`where`), the
 * part of the picture that is noise, and a picture of the change.
 */
export function comparePictures(before, after) {
  // The two sides' first pictures decide the answer when all are the same file.
  if ([...before, ...after].every((file) => file.equals(before[0]))) return { changed: 0, noise: 0, diff: null }
  const [olds, news] = [before, after].map((side) => side.map((file) => PNG.sync.read(file)))
  const [old, now] = [olds[0], news[0]]
  const { width, height } = old
  const changed = differingPixels(old, now)
  if (!changed) return { changed: Math.max(width * height, now.width * now.height), noise: 0, diff: null }

  const moving = new Uint8Array(changed.length)
  for (const side of [olds, news]) {
    for (const other of side.slice(1)) {
      const mask = differingPixels(side[0], other)
      if (!mask) return { changed: 0, noise: 1, diff: null }
      for (let i = 0; i < mask.length; i += 1) moving[i] |= mask[i]
    }
  }
  const noise = spread(moving, width, height, NOISE_REACH)

  let count = 0
  let noisy = 0
  const [xs, ys] = [new Set(), new Set()]
  const diff = new PNG({ width, height })
  for (let i = 0; i < changed.length; i += 1) {
    const at = i * 4
    noisy += noise[i]
    const real = changed[i] && !noise[i]
    if (real) {
      count += 1
      xs.add(i % width)
      ys.add(Math.floor(i / width))
    }
    const grey = 255 - (255 - (now.data[at] + now.data[at + 1] + now.data[at + 2]) / 3) * 0.25
    diff.data[at] = real ? 230 : grey
    diff.data[at + 1] = real ? 0 : grey
    diff.data[at + 2] = real ? 60 : grey
    diff.data[at + 3] = 255
  }
  const isChange = count >= MIN_CHANGED_PIXELS
  if (!isChange) return { changed: 0, noise: noisy / changed.length, diff: null }
  const [columns, rows] = [xs, ys].map((set) => [...set].sort((a, b) => a - b))
  const where = `x ${columns[0]} to ${columns.at(-1)}, y ${rows[0]} to ${rows.at(-1)}`
  return { changed: count, noise: noisy / changed.length, diff: PNG.sync.write(diff), where }
}

// Ages, clock times, ids, ports and what a process weighs, which no two runs share.
function steady(text) {
  return text
    .replace(/\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi, '<id>')
    .replace(/\b(?=[0-9a-f]*\d)[0-9a-f]{7,40}\b/gi, '<hash>')
    .replace(/\b\d{1,2}:\d{2}(:\d{2})?(\s?[AP]M)?\b/gi, '<time>')
    .replace(/\b(127\.0\.0\.1|localhost):\d+/g, '$1:<port>')
    .replace(/\b\d+(\.\d+)?\s?(ms|s|sec|secs|seconds?|m|min|mins|minutes?|h|hours?)\b/g, '<age>')
    .replace(
      /\b(\w+day, )?(January|February|March|April|May|June|July|August|September|October|November|December) \d{1,2}, \d{4}\b/g,
      '<date>',
    )
    .replace(/[+−-]?\d+(\.\d+)?\s?(B|KB|MB|GB|KiB|MiB|GiB|%)(?!\w)/g, '<amount>')
    .replace(/\bProcess \d+/g, 'Process <id>')
    .replace(/\/(conversations|handoffs)\/[\w.-]+/g, '/$1/<id>')
    .replace(/\bjust now\b/gi, '<age>')
}

function countLines(tree) {
  const counts = new Map()
  for (const line of steady(tree).split('\n')) {
    const text = line.trim().replace(/:$/, '')
    if (text) counts.set(text, (counts.get(text) ?? 0) + 1)
  }
  return counts
}

/** The lines that every pass of one side has more of than any pass of the other. */
export function compareTrees(before, after) {
  const [olds, news] = [before, after].map((side) => side.map(countLines))
  const more = (these, those) =>
    [...these[0].keys()].filter((line) => {
      const least = Math.min(...these.map((counts) => counts.get(line) ?? 0))
      const most = Math.max(...those.map((counts) => counts.get(line) ?? 0))
      return least > most
    })
  return { removed: more(olds, news), added: more(news, olds) }
}

const inEvery = (lists) => lists[0].filter((item) => lists.every((list) => list.includes(item)))

/** One side's say on a screen: how it went in the passes that tried it. */
function sideOf(passes, name) {
  const tries = passes.flatMap((pass) => pass.get(name) ?? [])
  if (!tries.length) return null
  if (tries.every((each) => each.screen.skipped)) return { skipped: tries[0].screen.skipped }
  // A step that failed in one pass and worked in another is a slip, not a fault.
  const worked = tries.filter((each) => !each.screen.failures.length)
  const errors = inEvery(tries.map((each) => each.screen.errors.map((error) => steady(error).replace(/\d+/g, 'N'))))
  return { worked, failures: worked.length ? [] : tries[0].screen.failures, errors, tries }
}

function compareScreen(name, before, after, outDir) {
  const [old, now] = [sideOf(before, name), sideOf(after, name)]
  const { group } = [...after, ...before].find((pass) => pass.has(name)).get(name).screen
  const row = { name, group, verdict: 'same', reasons: [], removed: [], added: [], pictures: [] }
  const settle = (verdict, ...reasons) => Object.assign(row, { verdict, reasons })

  if (!old) return settle('new')
  if (!now) return settle('gone')
  if (old.skipped || now.skipped) return settle('skipped', old.skipped ?? now.skipped)
  if (now.failures.length && old.failures.length) return settle('not-run', ...now.failures)
  if (now.failures.length) {
    settle('broken', ...now.failures)
    keepPictures(row, old.worked, now.tries, outDir)
    return row
  }
  if (old.failures.length) return settle('new', `Before, a step failed: ${old.failures[0]}`)

  const keyed = (list) => new Map(list.map((each) => [`${each.size}|${each.theme ?? ''}`, each]))
  const files = (side, kind, key) =>
    side.worked.flatMap((each) => {
      const found = keyed(each.screen[kind]).get(key)
      return found ? [readFileSync(join(each.at, found.file))] : []
    })
  const keys = (kind) => [
    ...new Set([old, now].flatMap((side) => side.worked.flatMap((each) => [...keyed(each.screen[kind]).keys()]))),
  ]

  for (const key of keys('trees')) {
    const [a, b] = [old, now].map((side) => files(side, 'trees', key).map(String))
    if (!a.length || !b.length) {
      row.reasons.push(`Only ${a.length ? 'before' : 'after'} has ${key.split('|')[0]}`)
      continue
    }
    const { removed, added } = compareTrees(a, b)
    row.removed = [...new Set([...row.removed, ...removed])]
    row.added = [...new Set([...row.added, ...added])]
  }
  let unsteady = false
  for (const key of keys('shots')) {
    const [size, theme] = key.split('|')
    const [a, b] = [files(old, 'shots', key), files(now, 'shots', key)]
    if (!a.length || !b.length) continue
    const result = comparePictures(a, b)
    if (result.noise > MAX_NOISE) unsteady = true
    if (!result.changed) continue
    const picture = { size, theme, changedPixels: result.changed, where: result.where }
    row.pictures.push(savePicture(picture, `${name}--${slug(size)}-${theme}`, a[0], b[0], result.diff, outDir))
  }

  const newErrors = now.errors.filter((error) => !old.errors.includes(error))
  if (newErrors.length) return settle('broken', ...newErrors.map((error) => `New console error: ${error}`))
  if (row.pictures.length || row.removed.length || row.added.length || row.reasons.length) row.verdict = 'changed'
  else if (unsteady) settle('unsteady', 'Too much of the picture moves between two passes over one build.')
  return row
}

const slug = (text) =>
  text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')

function savePicture(picture, stem, before, after, diff, outDir) {
  for (const [side, data] of Object.entries({ before, after, diff })) {
    if (!data) continue
    picture[side] = `pictures/${stem}--${side}.png`
    writeFileSync(join(outDir, picture[side]), data)
  }
  return picture
}

/** A broken screen's pictures: where it should have got to, and where it stopped. */
function keepPictures(row, worked, stopped, outDir) {
  for (const shot of worked[0].screen.shots) {
    const other = stopped[0].screen.shots.find((each) => each.size === shot.size && each.theme === shot.theme)
    const stem = `${row.name}--${slug(shot.size)}-${shot.theme}`
    const picture = { size: shot.size, theme: shot.theme, before: `pictures/${stem}--before.png` }
    copyFileSync(join(worked[0].at, shot.file), join(outDir, picture.before))
    if (other) {
      picture.after = `pictures/${stem}--after.png`
      copyFileSync(join(stopped[0].at, other.file), join(outDir, picture.after))
    }
    row.pictures.push(picture)
  }
}

const VERDICTS = [
  ['broken', 'Broken'],
  ['not-run', 'Not run'],
  ['changed', 'Changed'],
  ['unsteady', 'Unsteady'],
  ['new', 'New'],
  ['gone', 'Gone'],
  ['skipped', 'Skipped'],
  ['same', 'The same'],
]

const escape = (text) =>
  String(text).replace(/[&<>"]/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[char])

function page(rows, title) {
  const of = (verdict) => rows.filter((row) => row.verdict === verdict)
  const figure = (src, caption) =>
    src
      ? `<figure><a href="${escape(src)}"><img loading="lazy" src="${escape(src)}" alt=""></a><figcaption>${caption}</figcaption></figure>`
      : ''
  const section = (row) =>
    `<section id="${escape(row.name)}"><h3>${escape(row.name)} <small>${escape(row.group)}</small></h3>` +
    row.reasons.map((reason) => `<p>${escape(reason)}</p>`).join('') +
    (row.removed.length || row.added.length
      ? `<pre>${row.removed.map((line) => `<del>- ${escape(line)}</del>`).join('\n')}${row.removed.length && row.added.length ? '\n' : ''}${row.added.map((line) => `<ins>+ ${escape(line)}</ins>`).join('\n')}</pre>`
      : '') +
    row.pictures
      .map(
        (picture) =>
          `<div class="shots">${figure(picture.before, `Before · ${escape(picture.size)} · ${picture.theme}`)}` +
          `${figure(picture.after, 'After')}${figure(picture.diff, `${picture.changedPixels} pixels differ`)}</div>`,
      )
      .join('') +
    '</section>'
  const body = VERDICTS.filter(([verdict]) => of(verdict).length)
    .map(([verdict, label]) =>
      ['same', 'skipped', 'new', 'gone'].includes(verdict)
        ? `<h2>${label} (${of(verdict).length})</h2><p>${of(verdict)
            .map((row) => escape(row.name))
            .join(', ')}</p>`
        : `<h2>${label} (${of(verdict).length})</h2>${of(verdict).map(section).join('')}`,
    )
    .join('')
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>${escape(title)}</title>
<style>
  :root { color-scheme: light dark; font: 14px/1.5 system-ui, sans-serif; }
  body { margin: 24px; }
  h2 { margin-top: 40px; }
  h3 { margin: 28px 0 8px; font-size: 15px; }
  small { color: #888; font-weight: normal; }
  .shots { display: grid; grid-template-columns: repeat(3, 1fr); gap: 12px; margin-bottom: 12px; }
  figure { margin: 0; }
  img { width: 100%; border: 1px solid #8884; border-radius: 6px; display: block; }
  figcaption { color: #888; font-size: 12px; }
  pre { overflow: auto; max-height: 320px; padding: 8px; border: 1px solid #8884; border-radius: 6px; font-size: 12px; }
  del { color: #d33; text-decoration: none; } ins { color: #2a8; text-decoration: none; }
</style>
</head>
<body>
<h1>${escape(title)}</h1>
<p>${escape(tally(rows))}</p>
${body}
</body>
</html>
`
}

function tally(rows) {
  const parts = VERDICTS.map(([verdict, label]) => [
    label.toLowerCase(),
    rows.filter((row) => row.verdict === verdict).length,
  ])
  return `${rows.length} screens: ${parts
    .filter(([, count]) => count)
    .map(([label, count]) => `${count} ${label}`)
    .join(', ')}.`
}

function summary(rows, title) {
  const lines = [`## ${title}`, '', tally(rows), '']
  for (const [verdict, label] of VERDICTS) {
    if (verdict === 'same') continue
    const these = rows.filter((row) => row.verdict === verdict)
    if (!these.length) continue
    lines.push(`### ${label} (${these.length})`, '')
    for (const row of these) {
      const facts = [...row.reasons]
      if (row.removed.length || row.added.length) {
        facts.push(`${row.removed.length} lines gone from the tree and ${row.added.length} new`)
      }
      const most = row.pictures
        .filter((picture) => picture.changedPixels)
        .sort((a, b) => b.changedPixels - a.changedPixels)[0]
      if (most) {
        const place = most.where ? ` (${most.size} ${most.theme}, ${most.where})` : ''
        facts.push(`up to ${most.changedPixels} pixels differ${place}`)
      }
      // A console error can hold anything, so it stays inside code marks on one line.
      const words = facts.join('; ').replace(/[`\r\n]+/g, ' ')
      lines.push(`- **${row.name}**${words ? `: \`${words}\`` : ''}`)
      for (const [sign, list] of Object.entries({ '-': row.removed, '+': row.added }))
        for (const line of list.slice(0, 3))
          lines.push(`  - \`${sign} ${line.replace(/[`\r\n]+/g, ' ').slice(0, 200)}\``)
    }
    lines.push('')
  }
  return `${lines.join('\n')}\n`
}

export function compareWalks(beforeDir, afterDir, outDir, title = 'What changed on the screens') {
  const [before, after] = [loadSide(beforeDir), loadSide(afterDir)]
  mkdirSync(join(outDir, 'pictures'), { recursive: true })
  const names = new Set([...after, ...before].flatMap((pass) => [...pass.keys()]))
  const rows = [...names].map((name) => compareScreen(name, before, after, outDir))
  writeFileSync(join(outDir, 'compare.json'), `${JSON.stringify({ title, screens: rows }, null, 2)}\n`)
  writeFileSync(join(outDir, 'index.html'), page(rows, title))
  writeFileSync(join(outDir, 'summary.md'), summary(rows, title))
  return rows
}

function main() {
  const dirs = []
  let out = null
  let title
  const argv = process.argv.slice(2)
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === '--out') out = resolve(argv[++i])
    else if (argv[i] === '--title') title = argv[++i]
    else dirs.push(resolve(argv[i]))
  }
  if (dirs.length !== 2 || !out) {
    console.error('usage: npm run screens:compare -- <before> <after> --out <dir> [--title <text>]')
    process.exit(2)
  }
  const rows = compareWalks(dirs[0], dirs[1], out, title)
  const text = readFileSync(join(out, 'summary.md'), 'utf8')
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, text)
  console.log(text)
  console.log(`[screens] open ${join(out, 'index.html')}`)
  if (rows.some((row) => row.verdict === 'broken' || row.verdict === 'not-run')) process.exit(1)
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) main()
