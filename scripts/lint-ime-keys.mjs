#!/usr/bin/env node
// Input method gate: a key handler asks `isImeKey`, never `isComposing` alone.
//
// Safari sends the Enter that confirms a Japanese, Chinese or Korean word with
// `isComposing` already false, so a handler that reads only the flag sends a
// half-written message. `src/renderer/src/utils/imeKey.ts` reads both signs.
// Under src/renderer/src this fails on `nativeEvent.isComposing` read anywhere
// else. Tests are not scanned. Exit 1 with `file:line: rule` findings, 0
// otherwise.

import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { finish, scanRoot, walkFiles } from './lib/source-files.mjs'

const root = scanRoot()
const HELPER = 'src/renderer/src/utils/imeKey.ts'
const isSource = (name) => /\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name)

const violations = []
let scanned = 0
for (const path of walkFiles(root, 'src/renderer/src', isSource)) {
  if (path === HELPER) continue
  scanned += 1
  readFileSync(join(root, path), 'utf8')
    .split('\n')
    .forEach((line, index) => {
      if (/\bnativeEvent\??\.isComposing\b/.test(line))
        violations.push(`${path}:${index + 1}: ask isImeKey(event) (utils/imeKey.ts)`)
    })
}

finish(violations, {
  failed: 'Input method gate failed',
  passed: `lint-ime-keys: ok (${scanned} files; 0 violations)`,
})
