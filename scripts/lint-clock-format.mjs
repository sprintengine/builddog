#!/usr/bin/env node
// Clock gate: a date or a time is written by `utils/clockFormat.ts`.
//
// Settings > Appearance > Clock is one choice for the whole window, and
// `toLocaleString()` on a date does not know it: a person on a 24-hour clock
// read "3:05 PM" in eleven tooltips. Under src/renderer/src this fails on
// `toLocaleTimeString`, `toLocaleDateString`, and `toLocaleString` on a
// `new Date(...)`. A number's `toLocaleString` is fine. Tests are not scanned.
// Exit 1 with `file:line: rule` findings, 0 otherwise.

import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { finish, scanRoot, walkFiles } from './lib/source-files.mjs'

const root = scanRoot()
const isSource = (name) => /\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name)
const DATE_WORDS = /\.toLocale(?:Date|Time)String\(|new Date\([^;]*?\)\.toLocaleString\(/g

const violations = []
let scanned = 0
for (const path of walkFiles(root, 'src/renderer/src', isSource)) {
  scanned += 1
  const text = readFileSync(join(root, path), 'utf8')
  for (const match of text.matchAll(DATE_WORDS)) {
    const line = text.slice(0, match.index).split('\n').length
    violations.push(`${path}:${line}: use formatDateTime, formatTimeOfDay or formatDay (utils/clockFormat.ts)`)
  }
}

finish(violations, {
  failed: 'Clock gate failed',
  passed: `lint-clock-format: ok (${scanned} files; 0 violations)`,
})
