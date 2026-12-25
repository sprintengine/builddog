#!/usr/bin/env node
// Door-surface brand gates — the mechanically checkable rules a
// door page must pass:
//
//  1. A door page never paints the themed canvas: `--bg-app` is forbidden
//     under components/workspace/globalSurface/ (owner ruling 2026-07-23 —
//     sage is sidebar/chrome identity; doors paint --bg-surface).
//  2. Marketing radii are reject-on-sight in panels: `rounded-2xl`/`rounded-3xl`
//     are forbidden anywhere under src/renderer/src/components.
//
// Exit 1 with file:line findings on any violation, 0 otherwise.

import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { finish, walkFiles } from './lib/source-files.mjs'

const root = process.cwd()
const COMPONENTS = 'src/renderer/src/components'
const DOORS = `${COMPONENTS}/workspace/globalSurface`

// Tests name the shapes they check for.
const isSource = (name) => /\.(tsx?|css)$/.test(name) && !/\.test\.tsx?$/.test(name)

const violations = []

function scan(file, pattern, message) {
  const lines = readFileSync(join(root, file), 'utf8').split('\n')
  lines.forEach((line, index) => {
    if (!pattern.test(line)) return
    // Escape hatch mirrors lint-design-tokens: an explicit annotation on the
    // line marks a reviewed exception.
    if (line.includes('door-surfaces-allow')) return
    violations.push(`${file}:${index + 1}: ${message}`)
  })
}

for (const file of walkFiles(root, DOORS, isSource)) {
  scan(file, /var\(--bg-app\)/, 'door surfaces paint --bg-surface, never the themed canvas (--bg-app)')
}
for (const file of walkFiles(root, COMPONENTS, isSource)) {
  scan(file, /rounded-(2xl|3xl)/, 'marketing radii are reject-on-sight in panels (rounded-2xl/3xl)')
}

finish(violations, {
  failed: 'Door-surface brand gate failed',
  passed: 'lint-door-surfaces: ok (scanned globalSurface + components; 0 violations)',
})
