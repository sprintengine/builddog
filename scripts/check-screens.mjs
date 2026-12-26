#!/usr/bin/env node
// Every part of the app is on a screen that the nightly screen walk pictures,
// or is excused in scripts/screens/not-pictured.mjs with a reason. Run by
// `npm run lint`, and it starts nothing: it reads the source and the list of
// screens. So a Settings section, a page, a window, a dialog or a menu that is added
// comes with a screen in the same change. The phone app has a walk of its own
// (mobile/scripts/screens/), which is held to its routes the same way.

import { resolve } from 'node:path'

import { routes } from '../mobile/scripts/screens/coverage.mjs'
import { NOT_PICTURED as PHONE_NOT_PICTURED, SCREENS as PHONE_SCREENS } from '../mobile/scripts/screens/screens.mjs'
import { parts } from './screens/coverage.mjs'
import { NOT_PICTURED } from './screens/not-pictured.mjs'
import { SCREENS } from './screens/screens.mjs'

const root = resolve(import.meta.dirname, '..')

/** What does not match between the parts of an app, the screens that picture them and the excuses. */
function mismatches(known, screens, excuses) {
  const covered = new Set(screens.flatMap((screen) => screen.covers ?? []))
  const excused = Object.keys(excuses)
  const problems = []
  for (const [tag, where] of known) {
    if (!covered.has(tag) && !excused.includes(tag)) problems.push(`${tag} (${where}) is on no screen`)
  }
  for (const tag of covered) if (!known.has(tag)) problems.push(`a screen covers ${tag}, which the app does not have`)
  for (const tag of excused) {
    if (!known.has(tag)) problems.push(`NOT_PICTURED excuses ${tag}, which the app does not have`)
    else if (covered.has(tag)) problems.push(`NOT_PICTURED excuses ${tag}, which has a screen`)
  }
  const names = screens.map((screen) => screen.name)
  for (const name of new Set(names.filter((each, index) => names.indexOf(each) !== index)))
    problems.push(`two screens are named ${name}`)
  return problems
}

const known = parts(root)
const problems = mismatches(known, SCREENS, NOT_PICTURED)
// The source is read with patterns, and one that stops matching would find
// nothing missing for ever after.
for (const kind of ['settings:', 'pane:', 'component:', 'menu:', 'tab:', 'pill:']) {
  if (![...known.keys()].some((tag) => tag.startsWith(kind)))
    problems.push(`no ${kind} part was found in the source: scripts/screens/coverage.mjs no longer reads it`)
}

const phoneRoutes = new Map(routes(root).map((route) => [route, 'mobile/src/navigation/types.ts']))
const phoneProblems = mismatches(phoneRoutes, PHONE_SCREENS, PHONE_NOT_PICTURED)
for (const route of ['Pairing', 'Conversation']) {
  if (!phoneRoutes.has(route))
    phoneProblems.push(
      `no ${route} route was found in the source: mobile/scripts/screens/coverage.mjs no longer reads it`,
    )
}

function report(title, found, advice) {
  if (!found.length) return
  console.error(title)
  for (const problem of found) console.error(`  ${problem}`)
  console.error(advice)
}
report(
  'The screen walk does not match the app:',
  problems,
  'Add a screen in scripts/screens/screens/ that names the part in `covers` (scripts/screens/screens.mjs).',
)
report(
  "The phone's screen walk does not match the phone app:",
  phoneProblems,
  'Add a screen in mobile/scripts/screens/screens/ that names the route in `covers` (mobile/scripts/screens/screens.mjs).',
)
if (problems.length || phoneProblems.length) process.exit(1)

const count = (screens) => new Set(screens.flatMap((screen) => screen.covers ?? [])).size
console.log(
  `screen walk: ${SCREENS.length} screens cover ${count(SCREENS)} parts of the app, ${Object.keys(NOT_PICTURED).length} excused; ` +
    `${PHONE_SCREENS.length} cover ${count(PHONE_SCREENS)} routes of the phone app, ${Object.keys(PHONE_NOT_PICTURED).length} excused.`,
)
