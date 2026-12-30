#!/usr/bin/env node
// Probes for the startup graph gate (scripts/lint-startup-graph.mjs). A green
// gate proves that it found nothing; these prove that it would find something.
// Each one lays out a scratch tree with a stand-in for every file that the gate
// keeps out of the launch, and a main.tsx that reaches one of them, or not.

import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { finishProbes, probe } from './probe.mjs'

const gate = resolve(dirname(fileURLToPath(import.meta.url)), '..', 'lint-startup-graph.mjs')
const RENDERER = 'src/renderer/src'
const ROWS = 'components/panels/agentChat/timelineRows.tsx'
const keptOut = [...readFileSync(gate, 'utf8').matchAll(/^ {2}'([^']+\.tsx?)':/gm)].map((match) => match[1])

function run(files) {
  const root = mkdtempSync(join(tmpdir(), 'startup-graph-probe-'))
  try {
    const tree = { ...Object.fromEntries(keptOut.map((file) => [file, 'export const part = 1\n'])), ...files }
    for (const [file, source] of Object.entries(tree)) {
      if (source === null) continue
      mkdirSync(dirname(join(root, file)), { recursive: true })
      writeFileSync(join(root, file), source)
    }
    const { status, stdout, stderr } = spawnSync(process.execPath, [gate, '--root', root], { encoding: 'utf8' })
    return { status, output: stdout + stderr }
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
}

const main = `${RENDERER}/main.tsx`

probe('a part that only a dynamic import reaches passes', () => {
  const { status, output } = run({ [main]: `void import('./${ROWS}').then(console.log)\n` })
  assert.equal(status, 0, output)
})

probe('a type taken from a part passes, since the bundler drops it', () => {
  const { status, output } = run({ [main]: `import type { part } from './${ROWS}'\nexport type Part = typeof part\n` })
  assert.equal(status, 0, output)
})

probe('a static import through another file is found, even beside a dynamic one', () => {
  const { status, output } = run({
    [main]: `import { badge } from './Badge'\nconsole.log(badge, import('./${ROWS}'))\n`,
    [`${RENDERER}/Badge.tsx`]: `export { part as badge } from './${ROWS}'\n`,
  })
  assert.equal(status, 1, output)
  assert.match(output, /main\.tsx\s+-> src\/renderer\/src\/Badge\.tsx\s+-> .*timelineRows\.tsx/)
})

probe('a part that was moved is said, so the gate cannot go quiet', () => {
  const { status, output } = run({ [main]: 'console.log(1)\n', [`${RENDERER}/${ROWS}`]: null })
  assert.equal(status, 1, output)
  assert.match(output, /timelineRows\.tsx: it is gone/)
})

finishProbes('startup graph gate')
