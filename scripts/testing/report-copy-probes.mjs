#!/usr/bin/env node
// Probes for the copy gate (`scripts/report-copy.mjs --check`). `npm run lint`
// going green proves the gate found nothing new; these prove it would find
// what it is meant to, and leave alone what it is meant to.

import assert from 'node:assert/strict'

import {
  baseBaseline,
  compareBaseline,
  isExcludedFile,
  scanSource,
  scanSourceMarked,
  toPosix,
} from '../report-copy.mjs'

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

const words = (file, source) => scanSource(file, source).map((hit) => hit.text)

probe('a Windows path is keyed and excluded as a POSIX one', () => {
  assert.equal(toPosix('src\\renderer\\src\\App.tsx'), 'src/renderer/src/App.tsx')
  assert.equal(isExcludedFile('src\\renderer\\src\\App.test.tsx'), true)
  assert.equal(isExcludedFile('src\\shared\\copy\\en.ts'), true)
  assert.equal(isExcludedFile('src\\main\\node_modules\\x.ts'), true)
  assert.equal(isExcludedFile('src\\main\\automation\\tailnet\\pairing.ts'), false)
  const [hit] = scanSource('src\\renderer\\src\\Probe.ts', "export const a = { message: 'It did not save.' }")
  assert.equal(hit.file, 'src/renderer/src/Probe.ts')
})

probe('the shapes people read are counted', () => {
  const found = words(
    'src/renderer/src/Probe.tsx',
    `
    const a = { text: 'Saved to the project.' }
    toast.error('Could not save the file.')
    toastRef.current.show({ tone: 'error', words: 'The desktop did not answer.' })
    setMessage({ tone: 'warn', note: 'Try again in a minute.' })
    throw new Error('The folder is gone.')
    throw new StudioError('refused', 'That chat is closed.')
    const why = errorMessage(error, 'The copy failed.')
    const b = <span>{ready ? 'Ready to go' : 'Waiting for the machine'}</span>
    const c = <button aria-label="close">done</button>
  `,
  )
  for (const expected of [
    'Saved to the project.',
    'Could not save the file.',
    'The desktop did not answer.',
    'Try again in a minute.',
    'The folder is gone.',
    'That chat is closed.',
    'The copy failed.',
    'Ready to go',
    'Waiting for the machine',
    'close',
    'done',
  ])
    assert.ok(found.includes(expected), `counts "${expected}" (found ${JSON.stringify(found)})`)
})

probe('log lines, ids, class lists and agent tool definitions are not counted', () => {
  const found = words(
    'src/main/automation/probe-tools.ts',
    `
    console.warn('The cache was cold.')
    logger.error('Gateway closed with 1006.')
    deps.log('The server restarted.')
    this.logger.info('Boot took 3 s.')
    publishDiagnosticSync({ level: 'warning', title: 'Data folder set aside', message: 'Moved it.' })
    const tool = {
      name: 'chat.list',
      description: 'List the chats on this machine.',
      inputSchema: { type: 'object', properties: { id: { type: 'string', description: 'The chat id.' } } },
    }
    const d = { label: 'sidebar.toggle', className: 'flex px-2 text-meta' }
  `,
  )
  assert.deepEqual(found, [])
})

probe('a tool description outside a tool file is still counted, and so is the rest of automation', () => {
  assert.deepEqual(words('src/main/automation/tailnet/pairing.ts', "const r = { message: 'That code expired.' }"), [
    'That code expired.',
  ])
  assert.deepEqual(words('src/renderer/src/Card.tsx', "const r = { description: 'Opens the board.' }"), [
    'Opens the board.',
  ])
})

probe('a not-copy marker with a reason covers the next statement, property or element, and nothing else', () => {
  const { found, marked } = scanSourceMarked(
    'src/renderer/src/Probe.tsx',
    `
    // not-copy: only a caller that skips the schema can send this
    throw new Error('Unknown frame kind.')
    throw new Error('The folder is gone.')
    const r = {
      // not-copy: the protocol compares this value
      reason: 'Not Found',
      message: 'That chat is closed.',
    }
    const e = (
      <div>
        {/* not-copy: a sample that the test pane draws */}
        <p>Lorem ipsum dolor</p>
        <p>Ready to go</p>
      </div>
    )
    // not-copy:
    throw new Error('A marker without a reason covers nothing.')
  `,
  )
  assert.deepEqual(
    found.map((hit) => hit.text),
    ['The folder is gone.', 'That chat is closed.', 'Ready to go', 'A marker without a reason covers nothing.'],
  )
  assert.deepEqual(
    marked.map((hit) => [hit.text, hit.reason]),
    [
      ['Unknown frame kind.', 'only a caller that skips the schema can send this'],
      ['Not Found', 'the protocol compares this value'],
      ['Lorem ipsum dolor', 'a sample that the test pane draws'],
    ],
  )
})

probe('the baseline ratchets strictly', () => {
  const baseline = { 'a.ts': 2, 'b.ts': 1 }
  assert.deepEqual(compareBaseline({ 'a.ts': 2, 'b.ts': 1 }, baseline), [])
  assert.equal(compareBaseline({ 'a.ts': 3, 'b.ts': 1 }, baseline)[0]?.kind, 'over')
  assert.equal(compareBaseline({ 'a.ts': 2, 'b.ts': 1, 'c.ts': 1 }, baseline)[0]?.kind, 'over', 'a new file')
  assert.equal(compareBaseline({ 'a.ts': 1, 'b.ts': 1 }, baseline)[0]?.kind, 'under', 'a move not locked in')
  assert.equal(compareBaseline({ 'a.ts': 2 }, baseline)[0]?.kind, 'under', 'a stale key')
})

probe('against origin/main the baseline only goes down, and a rename carries its count', () => {
  const main = { 'a.ts': 2, 'b.ts': 1 }
  assert.deepEqual(compareBaseline({ 'a.ts': 1, 'b.ts': 1 }, { 'a.ts': 1, 'b.ts': 1 }, main), [])
  assert.equal(compareBaseline({ 'a.ts': 3, 'b.ts': 1 }, { 'a.ts': 3, 'b.ts': 1 }, main)[0]?.kind, 'risen')
  assert.equal(
    compareBaseline({ 'a.ts': 2, 'b.ts': 1, 'c.ts': 1 }, { 'a.ts': 2, 'b.ts': 1, 'c.ts': 1 }, main)[0]?.kind,
    'added',
  )
  assert.deepEqual(compareBaseline({ 'a2.ts': 2, 'b.ts': 1 }, { 'a2.ts': 2, 'b.ts': 1 }, main), [], 'a rename')
})

probe('a base branch named in CI but not fetched fails, rather than switching the comparison off', () => {
  const missing = () => ({ ok: false, out: '' })
  assert.match(baseBaseline('origin/feat/x', true, missing).error ?? '', /origin\/feat\/x is not fetched/)
  assert.deepEqual(baseBaseline('origin/main', false, missing), { baseline: null }, 'locally it is skipped')
  const noFileYet = (args) => (args[0] === 'rev-parse' ? { ok: true, out: '' } : { ok: false, out: '' })
  assert.deepEqual(baseBaseline('origin/feat/x', true, noFileYet), { baseline: null }, 'a base with no baseline yet')
  const present = (args) => (args[0] === 'rev-parse' ? { ok: true, out: '' } : { ok: true, out: '{"a.ts": 2}' })
  assert.deepEqual(baseBaseline('origin/feat/x', true, present), { baseline: { 'a.ts': 2 } })
})

if (failures > 0) {
  console.error(`\nreport-copy probes: ${failures} failed`)
  process.exit(1)
}
console.log('report-copy probes: all passed')
