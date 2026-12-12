import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { test } from 'node:test'

import { SERVER_BASE, checkText, checkTree, mask, ownSteps, report } from './check-image-layers.mjs'

// A server tree as the image holds it: the pinned Node and the server, under the image's server folder.
function plantTree(files) {
  const dir = mkdtempSync(join(tmpdir(), 'image-layers-test-'))
  const all = {
    [`${SERVER_BASE}/runtime/node-v22.15.0/bin/node`]: 'a binary that is not read',
    [`${SERVER_BASE}/runtime/node-v22.15.0/.ready`]: 'f'.repeat(64),
    [`${SERVER_BASE}/server-0.4.0/server.cjs`]: 'console.log("/home/node/work and /Users/dev/app")\n',
    [`${SERVER_BASE}/server-0.4.0/.ready`]: 'e'.repeat(64),
    ...files,
  }
  for (const [path, text] of Object.entries(all)) {
    mkdirSync(dirname(join(dir, path)), { recursive: true })
    writeFileSync(join(dir, path), text)
  }
  return dir
}

const WITHIN = [`${SERVER_BASE}/runtime`, `${SERVER_BASE}/server-0.4.0`]
const NODE = (path) => path.endsWith('/bin/node')

test('a clean tree passes, with the container user and the placeholders named in it', () => {
  const dir = plantTree({})
  try {
    assert.deepEqual(checkTree(dir, { within: WITHIN, skipContent: NODE, machine: [] }), [])
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('a planted token and a planted home path are caught, and the report masks them', () => {
  const token = `ghp_${'A1b2C3d4E5'.repeat(4)}`
  const dir = plantTree({
    [`${SERVER_BASE}/server-0.4.0/server.cjs`]: `const a = "${token}"\nconst b = "/Users/someone/projects/app/src/x.ts"\n`,
  })
  try {
    const findings = checkTree(dir, { within: WITHIN, skipContent: NODE, machine: [] })
    assert.deepEqual(
      findings.map((each) => [each.file, each.line, each.rule]),
      [
        [`${SERVER_BASE}/server-0.4.0/server.cjs`, 2, 'home path'],
        [`${SERVER_BASE}/server-0.4.0/server.cjs`, 1, 'token'],
      ],
    )
    const printed = report(findings).join('\n')
    assert.doesNotMatch(printed, /someone/u)
    assert.ok(!printed.includes(token))
    assert.equal(mask(token), `ghp… (${token.length} characters)`)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('the build machine, an email, a tailnet name and a private key are caught; a Windows home path too', () => {
  const machine = [
    { rule: 'build machine checkout', text: '/Volumes/build-box/checkout' },
    { rule: 'build machine name', text: 'build-box-7' },
  ]
  const text = [
    'const root = "/Volumes/build-box/checkout/src"',
    'built on build-box-7',
    'by someone@acme.dev, not git@github.com or dev@example.com',
    'at mac-mini.tail9999.ts.net, not tail1234.ts.net',
    '-----BEGIN OPENSSH PRIVATE KEY-----',
    'C:\\Users\\someone\\app',
  ].join('\n')
  assert.deepEqual(
    checkText(text, machine)
      .map((each) => `${each.line} ${each.rule}`)
      .sort(),
    [
      '1 build machine checkout',
      '2 build machine name',
      '3 email',
      '4 tailnet name',
      '5 private key',
      '6 home path',
    ],
  )
})

test('a file outside the server and its Node, and files that never belong, are caught by name and place', () => {
  const dir = plantTree({
    'home/node/.npm/_logs/debug.log': 'npm said something',
    'tmp/scratch': 'left behind',
    [`${SERVER_BASE}/server-0.4.0/.env`]: 'NOTHING=here',
    [`${SERVER_BASE}/server-0.4.0/server.cjs.map`]: '{}',
    [`${SERVER_BASE}/server-0.4.0/.git/HEAD`]: 'ref: refs/heads/main',
    [`${SERVER_BASE}/server-0.4.0/resources/.npmrc`]: 'registry=https://registry.npmjs.org/',
    [`${SERVER_BASE}/stray.txt`]: 'beside the trees',
  })
  try {
    const findings = checkTree(dir, { within: WITHIN, skipContent: NODE, machine: [] })
    const said = findings.map((each) => `${each.rule}: ${each.file}`).sort()
    for (const expected of [
      'outside the server and its Node: home',
      'outside the server and its Node: home/node/.npm/_logs/debug.log',
      'outside the server and its Node: tmp/scratch',
      `outside the server and its Node: ${SERVER_BASE}/stray.txt`,
      `file that does not belong: ${SERVER_BASE}/server-0.4.0/.env`,
      `file that does not belong: ${SERVER_BASE}/server-0.4.0/server.cjs.map`,
      `file that does not belong: ${SERVER_BASE}/server-0.4.0/.git`,
      `file that does not belong: ${SERVER_BASE}/server-0.4.0/resources/.npmrc`,
    ])
      assert.ok(said.includes(expected), `${expected}\n in\n${said.join('\n')}`)
    // The folders on the way to the server are not findings.
    assert.ok(!said.some((line) => line.endsWith(': opt') || line.endsWith(`: ${SERVER_BASE}`)))
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test("an image's own steps are the ones after its CMD, and an image without the server's is refused", () => {
  const history = [
    { created_by: '/bin/sh -c #(nop) ADD file:abc in /' },
    { created_by: 'CMD ["node"]', empty_layer: true },
    { created_by: 'RUN /bin/sh -c apt-get update # buildkit' },
    { created_by: 'CMD ["sleep" "infinity"]', empty_layer: true },
    { created_by: 'COPY runtime/node-v22.15.0/ /opt/sprintengine-studio/runtime/node-v22.15.0/ # buildkit' },
    { created_by: 'COPY server-0.4.0/ /opt/sprintengine-studio/server-0.4.0/ # buildkit' },
    { created_by: 'RUN /bin/sh -c out="$(… --version)" # buildkit' },
  ]
  assert.equal(ownSteps(history).length, 3)
  assert.throws(() => ownSteps(history.slice(0, 4)), /does not carry/u)
  assert.throws(() => ownSteps(history.slice(0, 3)), /cannot be told apart/u)
})

test("an author's address passes in a file of licence notices, and a token there is still caught", () => {
  const notices = `${SERVER_BASE}/server-0.4.0/dist/reader.licenses.txt`
  const dir = plantTree({
    [notices]: 'Copyright (c) Some Author <someone@acme.dev>\nghp_' + 'a'.repeat(36) + '\n',
    [`${SERVER_BASE}/server-0.4.0/dist/reader.js`]: '// by someone@acme.dev\n',
  })
  try {
    const findings = checkTree(dir, { within: WITHIN, skipContent: NODE, machine: [] })
    assert.deepEqual(findings.filter((each) => each.rule === 'email').map((each) => each.file), [
      `${SERVER_BASE}/server-0.4.0/dist/reader.js`,
    ])
    assert.equal(findings.filter((each) => each.file === notices).length, 1)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
