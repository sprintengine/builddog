#!/usr/bin/env node
// Every shared component (src/renderer/src/components/ui/) is in a specimen
// that `npm run screens:components` pictures, or is excused with a reason in
// scripts/screens/components/not-pictured.mjs. Run by `npm run lint`, and it
// builds nothing: it reads the source. So a component that is added comes with
// its variants and states laid out in the same change.

import { resolve } from 'node:path'

import { checkComponents } from './screens/component-coverage.mjs'
import { NOT_PICTURED } from './screens/components/not-pictured.mjs'

const excused = new Set(Object.keys(NOT_PICTURED))
const { problems, covered, known } = checkComponents(resolve(import.meta.dirname, '..'), excused)

// The source is read with patterns, and one that stops matching would find
// nothing missing for ever after.
if (!known.size) problems.push('no component was found: scripts/screens/component-coverage.mjs no longer reads them')

if (problems.length) {
  console.error('The pictures of the components do not match the components:')
  for (const problem of problems) console.error(`  ${problem}`)
  console.error('Add a specimen in scripts/screens/components/specimens/ that names the component in `covers`.')
  process.exit(1)
}
console.log(`component pictures: ${covered.size} components are in a specimen, ${excused.size} excused.`)
