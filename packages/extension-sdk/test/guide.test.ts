// The extension guide: the topic list and the files in guide/ are the same
// set, every topic one names exists, and nothing in it still sends an agent
// to the skill it replaced.

import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

import { test } from 'vitest'

import { COMPONENT_CATALOG, COMPONENT_EDIT_PROP, COMPONENT_LIMITS } from '../src/components/catalog.js'
import {
  EXTENSION_GUIDE_TOPICS,
  defaultGuideRoot,
  isExtensionGuideTopic,
  readExtensionGuideTopic,
} from '../src/guide.js'

const GUIDE = join(process.cwd(), 'packages/extension-sdk/guide')
const ids = EXTENSION_GUIDE_TOPICS.map((topic) => topic.id)

test('every topic is a file in guide/, and every file a topic', () => {
  assert.equal(defaultGuideRoot(), GUIDE)
  const files = readdirSync(GUIDE)
    .filter((name) => name.endsWith('.md'))
    .map((name) => name.slice(0, -'.md'.length))
  assert.deepEqual([...files].sort(), [...ids].sort())
  assert.equal(ids[0], 'start', 'start is read first')
  assert.equal(new Set(ids).size, ids.length)
})

test('a topic is read by its id only, never by a path', () => {
  assert.match(readExtensionGuideTopic('start') ?? '', /^# Building a BuildDog extension/)
  for (const id of ['../package', 'start.md', '/etc/passwd', '', 'Start']) {
    assert.equal(isExtensionGuideTopic(id), false, id)
    assert.equal(readExtensionGuideTopic(id), null, id)
  }
})

test('the topics a topic names exist, and none links a file or names the old skill', () => {
  for (const id of ids) {
    const text = readFileSync(join(GUIDE, `${id}.md`), 'utf8')
    for (const [, named] of text.matchAll(/the `([a-z-]+)` topic/g)) {
      assert.ok(ids.includes(named!), `${id}.md names a "${named}" topic that does not exist`)
    }
    assert.doesNotMatch(text, /\]\([a-z-]+\.md\)/, `${id}.md links a file; name the topic instead`)
    assert.doesNotMatch(text, /extension-builder|references\//, `${id}.md still points at the skill`)
  }
  const start = readExtensionGuideTopic('start') ?? ''
  for (const id of ids.filter((topic) => topic !== 'start')) {
    assert.ok(start.includes(`| \`${id}\` |`), `start's table of topics leaves out "${id}"`)
  }
})

test('the components topic lists every component of the catalogue, with each of its props', () => {
  const text = readExtensionGuideTopic('components') ?? ''
  for (const [name, entry] of Object.entries(COMPONENT_CATALOG)) {
    const row = text.split('\n').find((line) => line.startsWith(`| \`${name}\` |`))
    assert.ok(row, `the catalogue table has no row for ${name}`)
    assert.ok(row.includes(` | ${entry.since} | `), `${name} arrived in catalogue ${entry.since}`)
    for (const [prop, spec] of Object.entries(entry.props)) {
      if (prop === COMPONENT_EDIT_PROP) continue
      assert.ok(row.includes(`\`${prop}${spec.required ? '' : '?'}: `), `${name}'s row leaves out ${prop}`)
    }
  }
  assert.ok(text.includes(`| \`Select\` options | ${COMPONENT_LIMITS.maxSelectOptions}:`), 'the Select cap')
  assert.ok(text.includes(`| Nodes (components and texts) | ${COMPONENT_LIMITS.maxNodes} |`), 'the node cap')
})

test('every npx command that is served to agents runs the project’s own CLI and never fetches one', () => {
  // Without --no-install, npx in a project that lacks the bin (one made before
  // the SDK's rename) fetches a registry package of that name and runs it.
  const root = process.cwd()
  const served: string[] = [
    ...readdirSync(GUIDE)
      .filter((name) => name.endsWith('.md'))
      .map((name) => join(GUIDE, name)),
    join(root, 'packages/extension-sdk/templates/_shared/AGENTS.md'),
    join(root, 'packages/extension-sdk/README.md'),
    join(root, 'src/main/automation/extension-tools.ts'),
    join(root, 'src/main/extension-folders.ts'),
  ]
  // `init` runs before there is a project, so it names the scoped package to
  // fetch (`npx -p @builddog/extension-sdk`); `--no-install` would always fail there.
  let commands = 0
  for (const file of served) {
    const text = readFileSync(file, 'utf8')
    for (const [command] of text.matchAll(
      /npx (?:(?:-p|--package) \S+ |-[-\w]+ )*(?:builddog|sprintengine)-extension(?: init\b)?/gu,
    )) {
      commands += 1
      if (command.endsWith(' init'))
        assert.match(command, /^npx -p @builddog\/extension-sdk builddog-extension init$/u, `${file}: ${command}`)
      else assert.match(command, /^npx --no-install /u, `${file}: ${command}`)
    }
  }
  assert.ok(commands > 10, 'the guide and the tools name the CLI')
})

test("the components topic's surface panel runs: a viewer opened with no argument and with one subscribes", async () => {
  const { transform } = await import('sucrase')
  const surfaces = await import('../src/surfaces/index.js')
  const text = readFileSync(join(GUIDE, 'components.md'), 'utf8')
  const start = text.indexOf('### Defining the panel')
  const block = /```ts\n([\s\S]*?)```/u.exec(text.slice(start))![1]!
  // The example's own code, with its import taken from the source and its panel handed back.
  const body = block
    .replace(/^import \{([^}]*)\} from '@builddog\/extension-sdk\/surfaces'$/mu, 'const {$1} = surfaces')
    .replace('export function activate', 'function activate')
  const { code } = transform(`${body}\nreturn tasks`, { transforms: ['typescript'] })
  const tasks = new Function('surfaces', code)(surfaces) as import('../src/surfaces/index.js').SurfacePanel
  for (const [id, args] of [
    ['v1', undefined],
    ['v2', 't-1'],
  ] as const) {
    const got: unknown[] = []
    await tasks.server.subscribe({
      id,
      workspaceId: 'ws-1',
      ...(args === undefined ? {} : { args }),
      invoker: { clientId: 'owner', grants: [] },
      send: (down) => void got.push(down),
      close: () => undefined,
    })
    assert.equal(got.length, 2, id)
  }
})
