#!/usr/bin/env node
// Probes for the synchronous-call gate (`scripts/report-sync-calls.mjs
// --check`). `npm run lint` going green proves that the gate found nothing
// new; these prove that it counts what it is meant to, and that it fails and
// passes when it should.

import assert from 'node:assert/strict'

import { compareBaseline, countCalls, scanSource } from '../report-sync-calls.mjs'

let failures = 0
function probe(name, fn) {
  try {
    fn()
    console.log(`ok - ${name}`)
  } catch (error) {
    failures += 1
    console.error(`not ok - ${name}`)
    console.error(error)
  }
}

const names = (source, file = 'src/main/probe.ts') => scanSource(file, source).map((hit) => `${hit.family}:${hit.name}`)

probe('each family is counted', () => {
  const found = names(`
    import { readFileSync, existsSync } from 'node:fs'
    import * as fs from 'node:fs'
    import { execFileSync, spawnSync } from 'node:child_process'
    const a = readFileSync(path, 'utf8')
    if (existsSync(path)) fs.writeFileSync(path, a)
    fs.realpathSync.native(path)
    execFileSync('git', ['status'])
    childProcess.spawnSync('ls')
    require('node:child_process').execSync('pwd')
    const db = new SyncConnection(dbPath, { readOnly: true })
    const raw = new sqlite.DatabaseSync(dbPath)
    const timer = setInterval(tick, 1000)
    globalThis.setInterval(tick, 1000)
  `)
  assert.deepEqual(found, [
    'fs:readFileSync',
    'fs:existsSync',
    'fs:writeFileSync',
    'fs:realpathSync',
    'spawn:execFileSync',
    'spawn:spawnSync',
    'spawn:execSync',
    'db:SyncConnection',
    'db:DatabaseSync',
    'setInterval:setInterval',
    'setInterval:setInterval',
  ])
  assert.deepEqual(countCalls(scanSource('src/main/probe.ts', 'statSync(a); statSync(b); setInterval(f, 1)')), {
    fs: 2,
    setInterval: 1,
  })
})

probe('comments, strings, types and look-alikes are not counted', () => {
  const found = names(`
    // readFileSync(path) used to run here
    /* execSync('ls') */
    const hint = 'existsSync(path) is slow'
    const other = "setInterval(tick)"
    const shown = \`statSync(\${path})\`
    interface Files { existsSync(path: string): boolean; readFileSync: (p: string) => string }
    import { readFileSync } from 'node:fs'
    publishDiagnosticSync('event')
    const later = setTimeout(tick, 10)
    await fs.promises.readFile(path)
    const plain = new Connection(dbPath)
  `)
  assert.deepEqual(found, [])
})

probe('a call inside a template literal expression still counts', () => {
  assert.deepEqual(names('const s = `size ${statSync(p).size}`'), ['fs:statSync'])
})

probe('JavaScript and JSX files are parsed as well', () => {
  assert.deepEqual(names("const fs = require('fs'); fs.mkdirSync(dir)", 'src/server/run.cjs'), ['fs:mkdirSync'])
  assert.deepEqual(names('const a = <div>{existsSync(p) ? 1 : 2}</div>', 'src/main/probe.tsx'), ['fs:existsSync'])
})

probe('a count above its baseline fails', () => {
  const problems = compareBaseline({ 'a.ts': { fs: 3, setInterval: 1 } }, { 'a.ts': { fs: 2, setInterval: 1 } })
  assert.deepEqual(problems, [{ kind: 'over', file: 'a.ts', family: 'fs', count: 3, allowed: 2 }])
})

probe('a family that a file did not have before fails', () => {
  const problems = compareBaseline({ 'a.ts': { fs: 2, spawn: 1 } }, { 'a.ts': { fs: 2 } })
  assert.deepEqual(problems, [{ kind: 'over', file: 'a.ts', family: 'spawn', count: 1, allowed: 0 }])
})

probe('a new file with any count fails', () => {
  const problems = compareBaseline({ 'a.ts': { fs: 2 }, 'b.ts': { setInterval: 1 } }, { 'a.ts': { fs: 2 } })
  assert.deepEqual(problems, [{ kind: 'over', file: 'b.ts', family: 'setInterval', count: 1, allowed: 0 }])
})

probe('counts equal to the baseline pass', () => {
  const counts = { 'a.ts': { fs: 2, db: 1 }, 'b.ts': { spawn: 1, setInterval: 2 } }
  assert.deepEqual(compareBaseline(counts, structuredClone(counts)), [])
  assert.deepEqual(compareBaseline({}, {}), [])
})

probe('a fallen count fails until the baseline is rewritten, as the copy gate does', () => {
  const problems = compareBaseline({ 'a.ts': { fs: 1 } }, { 'a.ts': { fs: 2 }, 'gone.ts': { setInterval: 1 } })
  assert.deepEqual(problems, [
    { kind: 'under', file: 'a.ts', family: 'fs', count: 1, allowed: 2 },
    { kind: 'under', file: 'gone.ts', family: 'setInterval', count: 0, allowed: 1 },
  ])
})

if (failures > 0) {
  console.error(`\nreport-sync-calls probes: ${failures} failed`)
  process.exit(1)
}
console.log('report-sync-calls probes: all passed')
