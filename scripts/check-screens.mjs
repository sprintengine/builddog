#!/usr/bin/env node
// Every part of the app is on a screen that the nightly screen walk pictures,
// or is excused in scripts/screens/not-pictured.mjs with a reason. Run by
// `npm run lint`, and it starts nothing: it reads the source and the list of
// screens. So a Settings section, a page, a window, a dialog or a menu that is added
// comes with a screen in the same change.

import { resolve } from 'node:path'

import { parts } from './screens/coverage.mjs'
import { NOT_PICTURED } from './screens/not-pictured.mjs'
import { SCREENS } from './screens/screens.mjs'

const root = resolve(import.meta.dirname, '..')
const known = parts(root)
const covered = new Set(SCREENS.flatMap((screen) => screen.covers ?? []))
const excused = new Set(Object.keys(NOT_PICTURED))
const problems = []

// The source is read with patterns, and one that stops matching would find
// nothing missing for ever after.
for (const kind of ['settings:', 'pane:', 'component:', 'menu:', 'tab:', 'pill:']) {
  if (![...known.keys()].some((tag) => tag.startsWith(kind)))
    problems.push(`no ${kind} part was found in the source: scripts/screens/coverage.mjs no longer reads it`)
}
for (const [tag, where] of known) {
  if (!covered.has(tag) && !excused.has(tag)) problems.push(`${tag} (${where}) is on no screen`)
}
for (const tag of covered) if (!known.has(tag)) problems.push(`a screen covers ${tag}, which the app does not have`)
for (const tag of excused) {
  if (!known.has(tag)) problems.push(`not-pictured.mjs excuses ${tag}, which the app does not have`)
  else if (covered.has(tag)) problems.push(`not-pictured.mjs excuses ${tag}, which has a screen`)
}
const names = SCREENS.map((screen) => screen.name)
for (const name of new Set(names.filter((each, index) => names.indexOf(each) !== index)))
  problems.push(`two screens are named ${name}`)

if (problems.length) {
  console.error('The screen walk does not match the app:')
  for (const problem of problems) console.error(`  ${problem}`)
  console.error(
    'Add a screen in scripts/screens/screens/ that names the part in `covers` (scripts/screens/screens.mjs).',
  )
  process.exit(1)
}
console.log(`screen walk: ${SCREENS.length} screens cover ${covered.size} parts of the app, ${excused.size} excused.`)
