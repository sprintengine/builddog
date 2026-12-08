// The extension guide: the topic list and the files in guide/ are the same
// set, every topic one names exists, and nothing in it still sends an agent
// to the skill it replaced.

import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

import { test } from 'vitest'

import { COMPONENT_CATALOG, COMPONENT_LIMITS } from '../src/components/catalog.js'
import { componentsCatalogDocument } from '../src/components/surface-catalog.js'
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

test('the components topic lists every component of the catalogue, with each of its props as a panel writes them', () => {
  const text = readExtensionGuideTopic('components') ?? ''
  const document = componentsCatalogDocument() as {
    components: Record<string, { description: string; allOf: Array<{ properties?: object; required?: string[] }> }>
  }
  assert.deepEqual(Object.keys(document.components).sort(), Object.keys(COMPONENT_CATALOG).sort())
  for (const [name, entry] of Object.entries(document.components)) {
    const row = text.split('\n').find((line) => line.startsWith(`| \`${name}\` |`))
    assert.ok(row, `the catalogue table has no row for ${name}`)
    const since = /catalogue (\d+)/u.exec(entry.description)![1]
    assert.ok(row.includes(` | ${since} | `), `${name} arrived in catalogue ${since}`)
    const own = entry.allOf.find((part) => part.properties)!
    const required = new Set(own.required ?? [])
    for (const prop of Object.keys(own.properties!)) {
      if (['component', 'visible', 'text', 'children'].includes(prop)) continue
      assert.ok(row.includes(`\`${prop}${required.has(prop) ? '' : '?'}: `), `${name}'s row leaves out ${prop}`)
    }
  }
  assert.ok(text.includes(`| \`Select\` options | ${COMPONENT_LIMITS.maxSelectOptions}:`), 'the Select cap')
  assert.ok(text.includes(`| Nodes (components and texts) | ${COMPONENT_LIMITS.maxNodes} |`), 'the node cap')
})

test('every example in the components topic is a layout that the catalogue takes', async () => {
  const { transform } = await import('sucrase')
  const surfaces = await import('../src/surfaces/index.js')
  const text = readExtensionGuideTopic('components') ?? ''
  const blocks = [...text.matchAll(/```ts\n([\s\S]*?)```/gu)].map((found) => found[1]!)
  assert.ok(blocks.length >= 10)
  for (const block of blocks) {
    const body = block.replace(/^import [^\n]*\n/gmu, '').trim()
    const { code } = transform(`return (${body})`, { transforms: ['typescript'] })
    const layout = new Function(...Object.keys(surfaces), code)(...Object.values(surfaces))
    assert.doesNotThrow(() => surfaces.compileLayout(layout), body.slice(0, 80))
  }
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

/** The first fenced block of `language` after `heading` in a topic. */
function blockAfter(topic: string, heading: string, language: string): string {
  const text = readFileSync(join(GUIDE, `${topic}.md`), 'utf8')
  const at = text.indexOf(heading)
  assert.ok(at >= 0, `${topic}.md has no "${heading}"`)
  const found = new RegExp(`\`\`\`${language}\n([\\s\\S]*?)\`\`\``, 'u').exec(text.slice(at))
  assert.ok(found, `${topic}.md has no ${language} block after "${heading}"`)
  return found[1]!
}

/** Runs a block of TypeScript as a CommonJS module whose imports are the ones given. */
async function runBlock(code: string, modules: Record<string, unknown>): Promise<Record<string, unknown>> {
  const { transform } = await import('sucrase')
  const compiled = transform(code, { transforms: ['typescript', 'imports'] }).code
  const exports: Record<string, unknown> = {}
  const require = (name: string) => {
    assert.ok(Object.hasOwn(modules, name), `the block imports ${name}, which the test does not provide`)
    return modules[name]
  }
  new Function('require', 'exports', compiled)(require, exports)
  return exports
}

test("the panels topic's worked example runs: its manifest, its worker and its tests", async () => {
  const sdk = await import('../src/index.js')
  const surfaces = await import('../src/surfaces/index.js')
  const testing = await import('../src/testing.js')
  const validated = sdk.validateExtensionManifest(JSON.parse(blockAfter('panels', '## The manifest', 'json')), {
    authoring: true,
  })
  assert.ok(validated.ok, JSON.stringify(validated))
  const worker = await runBlock(blockAfter('panels', '## The whole worker', 'ts'), {
    '@builddog/extension-sdk/surfaces': surfaces,
    '@builddog/extension-sdk': sdk,
  })
  const cases: Array<[string, () => Promise<void>]> = []
  await runBlock(blockAfter('panels', '## Testing with the headless viewer', 'ts'), {
    'node:assert/strict': assert,
    'node:test': { test: (name: string, run: () => Promise<void>) => void cases.push([name, run]) },
    '@builddog/extension-sdk/testing': testing,
    '../extension/src/main': worker,
    './manifest': { manifest: validated.manifest },
  })
  assert.ok(cases.length >= 3)
  for (const [name, run] of cases) {
    try {
      await run()
    } catch (error) {
      throw new Error(
        `the panels topic's test "${name}" fails: ${String(error instanceof Error ? error.stack : error)}`,
      )
    }
  }
})

test("the panels topic's check scenarios are what defineSurfaceCheck takes", async () => {
  const testing = await import('../src/testing.js')
  const scenarios = await runBlock(blockAfter('panels', '### Check scenarios', 'ts'), {
    '@builddog/extension-sdk/testing': testing,
  })
  assert.deepEqual(Object.keys(scenarios.default as object), ['empty', 'with two entries'])
})

test("the panels topic's drawer and board are layouts that the catalogue takes, and its move handler places a card", async () => {
  const { transform } = await import('sucrase')
  const surfaces = await import('../src/surfaces/index.js')
  const run = (body: string) =>
    new Function(...Object.keys(surfaces), transform(body, { transforms: ['typescript'] }).code)(
      ...Object.values(surfaces),
    )
  const drawer = run(`${blockAfter('panels', '## Drawers, dialogs and the chosen item', 'ts')}\nreturn layout`)
  surfaces.compileLayout(drawer)
  const text = readFileSync(join(GUIDE, 'panels.md'), 'utf8')
  const board = text.slice(text.indexOf('## Moves on a board'))
  const [layout, handler] = [...board.matchAll(/```ts\n([\s\S]*?)```/gu)].map((found) => found[1]!)
  const actions = run(`return {${handler}}`) as Record<string, surfaces.SurfaceActionHandler>
  const panel = surfaces.definePanel({
    id: 'board',
    layout: run(`return (${layout!.trim()})`),
    load: () => ({
      lanes: [
        {
          key: 'todo',
          title: 'To do',
          total: 2,
          cards: [
            { key: 'a', title: 'A' },
            { key: 'b', title: 'B' },
          ],
        },
        { key: 'done', title: 'Done', total: 0, cards: [] },
      ],
    }),
    actions,
  })
  const testing = await import('../src/testing-surfaces.js')
  const view = await testing.openSurface(panel)
  await view.move({ type: 'BoardCard', label: 'B' }, { toLaneId: 'done', index: 0 })
  assert.deepEqual(view.refusals, [])
  assert.deepEqual(
    (view.read('/lanes') as Array<{ cards: Array<{ key: string }> }>).map((lane) => lane.cards.map((card) => card.key)),
    [['a'], ['b']],
  )
  await view.close()
})
