// Which shared components the specimens in components/ show, read from the
// source, so that `npm run lint` (scripts/check-components.mjs) can ask for one
// that is missing without building anything.

import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'

const UI = 'src/renderer/src/components/ui'
const SPECIMENS = 'scripts/screens/components/specimens'

const sources = (root, dir) =>
  readdirSync(join(root, dir))
    .filter((name) => name.endsWith('.tsx') && !name.endsWith('.test.tsx'))
    .map((name) => ({ file: join(dir, name), source: readFileSync(join(root, dir, name), 'utf8') }))

/** The components that a file exports: a capital first, and not a constant's capitals throughout. */
export function exportedComponents(source) {
  return [...source.matchAll(/^export (?:default )?(?:function|const) ([A-Z]\w*)/gm)]
    .map((match) => match[1])
    .filter((name) => !/^[A-Z][A-Z\d_]+$/.test(name))
}

const COVERS = /covers: \[([^\]]*)\]/g

/** The components that a file's specimens say they show. */
const coveredIn = (source) =>
  [...source.matchAll(COVERS)].flatMap(([, names]) => [...names.matchAll(/'(\w+)'/g)].map((match) => match[1]))

/** What a file uses, past its imports and what its specimens claim. */
const drawnIn = (source) =>
  new Set(
    source
      .replace(COVERS, '')
      .replace(/^import [^']*'[^']*'$|'[^'\n]*'/gm, '')
      .match(/\w+/g),
  )

/** What is wrong, a line for each. `ui` and `specimens` are files with their source. */
export function componentProblems(ui, specimens, excused) {
  const problems = []
  const known = new Map(ui.flatMap(({ file, source }) => exportedComponents(source).map((name) => [name, file])))
  const covered = new Set()
  for (const { file, source } of specimens) {
    const drawn = drawnIn(source)
    for (const component of new Set(coveredIn(source))) {
      covered.add(component)
      if (!known.has(component)) problems.push(`${file} covers ${component}, which ${UI} does not export`)
      else if (!drawn.has(component)) problems.push(`${file} covers ${component} and never draws it`)
    }
  }
  for (const [name, file] of known) {
    if (!covered.has(name) && !excused.has(name)) problems.push(`${name} (${file}) is in no specimen`)
  }
  for (const name of excused) {
    if (!known.has(name)) problems.push(`components/not-pictured.mjs excuses ${name}, which is gone`)
    else if (covered.has(name)) problems.push(`components/not-pictured.mjs excuses ${name}, which has a specimen`)
  }
  return { problems, covered, known }
}

export const checkComponents = (root, excused) =>
  componentProblems(sources(root, UI), sources(root, SPECIMENS), excused)
