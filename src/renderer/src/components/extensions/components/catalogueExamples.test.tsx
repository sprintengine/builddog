// @vitest-environment jsdom
// The design system's Catalogue tab, generated: every component of the
// catalogue with its props, its example in A2UI form, and the example drawn by
// the window's own controls. Each example (packages/extension-sdk/src/
// components/examples.ts) goes through the surface reader and ComponentsView
// as a panel does, and the markup that they draw is kept with the stylesheet
// that it needs, compiled from the app's own. The design system's
// build-catalog.mjs turns the file into the tab.
//
// A drift test, as the SDK's generated files are: run with
// UPDATE_EXTENSION_REFERENCE=1 to write design-system/surfaces/catalogue.json
// again, then `node design-system/scripts/build-catalog.mjs`. The check holds
// the file to what the catalogue owns: its components, their props and the
// markup of their examples. The stylesheet in the file is left out, so that a
// change to the app's styles anywhere else does not fail it. The stylesheet is
// compiled afresh whenever the file is written again.

import { spawnSync } from 'node:child_process'
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { act } from 'react'
import { createRoot } from 'react-dom/client'
import { afterAll, beforeAll, expect, test, vi } from 'vitest'

import {
  COMPONENT_CATALOG,
  COMPONENT_NAMES,
  type ComponentName,
} from '../../../../../../packages/extension-sdk/src/components/catalog'
import {
  COMPONENT_EXAMPLE_NOW,
  COMPONENT_EXAMPLES,
} from '../../../../../../packages/extension-sdk/src/components/examples'
import {
  COMPONENT_CATALOG_ID,
  componentsCatalogDocument,
} from '../../../../../../packages/extension-sdk/src/components/surface-catalog'
import type { ComponentChild } from '../../../../../../packages/extension-sdk/src/components/tree'
import { compileLayout } from '../../../../../../packages/extension-sdk/src/surfaces/index'
import { createSurfaceReader } from '../../../../../../packages/surface-reader/src/index'
import type { CliRuntimeOption } from '../../ui/cliRuntimeCatalog'
import { ComponentsView } from './ComponentsView'

const ROOT = process.cwd()
const BUNDLE = join(ROOT, 'design-system')
const OUT = join(BUNDLE, 'surfaces/catalogue.json')
const HOW =
  'Run `UPDATE_EXTENSION_REFERENCE=1 npx vitest run src/renderer/src/components/extensions/components/catalogueExamples.test.tsx`, which writes both.'
const UPDATE = process.env.UPDATE_EXTENSION_REFERENCE === '1'

// An example's moment and its runtimes are fixed, so the file is the same on every machine.
const RUNTIMES = [
  { value: 'claude-code', label: 'Claude Code', modelSelection: { options: [{ id: 'opus', label: 'Opus' }] } },
] as unknown as CliRuntimeOption[]

let zone: string | undefined
beforeAll(() => {
  zone = process.env.TZ
  process.env.TZ = 'UTC'
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(COMPONENT_EXAMPLE_NOW)
})
afterAll(() => {
  vi.useRealTimers()
  if (zone === undefined) delete process.env.TZ
  else process.env.TZ = zone
})

type Schema = Record<string, unknown>
type PropRow = { name: string; type: string; required: boolean }

/** A prop's schema in the few words of the guide's table. */
function describe(schema: Schema): string {
  const ref = typeof schema.$ref === 'string' ? schema.$ref : null
  if (ref) {
    const name = ref.slice(ref.lastIndexOf('/') + 1)
    if (name === 'Action') return 'action'
    if (name === 'DataBinding') return 'binding under /view'
    if (name === 'DynamicString') return 'string'
    if (name === 'DynamicNumber') return 'number'
    if (name === 'DynamicBoolean') return 'boolean'
    return name
  }
  const choices = (schema.oneOf ?? schema.anyOf) as Schema[] | undefined
  if (choices) {
    // A value given as itself, bound or computed: its own form says what it takes.
    const own = choices.filter(
      (each) => typeof each.$ref !== 'string' || !/(DataBinding|FunctionCall)$/u.test(each.$ref),
    )
    return [...new Set(own.map(describe))].join(' | ')
  }
  if (Array.isArray(schema.enum)) return schema.enum.map((each) => JSON.stringify(each).replace(/"/gu, "'")).join(' | ')
  if (schema.const === null) return 'null'
  if (schema.type === 'integer') return 'number'
  if (schema.type === 'array') return `${describe(schema.items as Schema)}[]`
  if (schema.type === 'object') {
    const properties = schema.properties as Record<string, Schema> | undefined
    if (!properties) return `{ [field]: ${describe(schema.additionalProperties as Schema)} }`
    const required = new Set((schema.required as string[] | undefined) ?? [])
    return `{ ${Object.keys(properties)
      .map((name) => `${name}${required.has(name) ? '' : '?'}`)
      .join(', ')} }`
  }
  return typeof schema.type === 'string' ? schema.type : 'value'
}

function propRows(name: ComponentName): PropRow[] {
  const document = componentsCatalogDocument() as {
    components: Record<string, { allOf: Array<{ properties?: Record<string, Schema>; required?: string[] }> }>
  }
  const own = document.components[name]!.allOf.find((part) => part.properties)!
  const required = new Set(own.required ?? [])
  return Object.entries(own.properties!)
    .filter(([prop]) => !['component', 'visible', 'children'].includes(prop))
    .map(([prop, schema]) => ({ name: prop, type: describe(schema), required: required.has(prop) }))
}

/** Every placeholder in a drawn tree. */
function placeholders(node: ComponentChild | null): string[] {
  if (node === null || typeof node === 'string') return []
  if (node.type === 'Unsupported') return [String(node.props.name)]
  return node.children.flatMap(placeholders)
}

type Drawn = { markup: string; surface: Record<string, unknown>; warnings: string[]; placeholders: string[] }

/** One example, through the reader and the window's controls, in a frame like the panel's own. */
function drawExample(name: ComponentName): Drawn {
  const example = COMPONENT_EXAMPLES[name]
  const layout = compileLayout(example.layout)
  const surface = {
    surfaceId: name,
    catalogId: COMPONENT_CATALOG_ID,
    ...(example.data ? { dataModel: example.data } : {}),
    components: layout.components,
  }
  const reader = createSurfaceReader({ send: () => {} })
  expect(reader.apply([{ version: '1.0', createSurface: surface }]), name).toEqual({ ok: true })
  const view = reader.view()
  if (!view.ok) throw new Error(`${name}: ${view.error}`)
  ;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
  // The panel's frame (SurfacePanelView): its scroll, and the layer that its overlays are drawn in.
  const frame = document.createElement('div')
  frame.className = 'relative isolate flex h-full min-h-0 flex-col overflow-hidden'
  frame.setAttribute('data-overlay-scope', '')
  const scroll = document.createElement('div')
  scroll.className = 'min-h-0 flex-1 overflow-auto p-[var(--sem-space-lg)]'
  const layer = document.createElement('div')
  layer.className = 'contents'
  frame.append(scroll, layer)
  document.body.appendChild(frame)
  const root = createRoot(scroll)
  act(() =>
    root.render(
      <ComponentsView
        tree={view.tree}
        revision={1}
        dispatch={() => {}}
        grantGesture={() => {}}
        openLink={() => {}}
        readImage={async () => null}
        inert={false}
        locale="en"
        run={name}
        agentRuntimes={RUNTIMES}
        overlayRoot={layer}
      />,
    ),
  )
  const markup = frame.outerHTML
  act(() => root.unmount())
  frame.remove()
  reader.dispose()
  return { markup, surface, warnings: view.warnings, placeholders: placeholders(view.tree) }
}

/** The stylesheet that the drawn markup needs: the app's, with only the utilities that it names. */
async function stylesheetFor(markup: string): Promise<string> {
  const { compile } = await import('@tailwindcss/node')
  const file = join(ROOT, 'src/renderer/src/assets/index.css')
  // The design system's tokens are the catalogue page's own, so that each example takes its mode from where it sits.
  const source = readFileSync(file, 'utf8').replace(/^@import '[^']*design-system\/foundations\/tokens\.css';$/mu, '')
  const compiler = await compile(source, {
    base: join(ROOT, 'src/renderer/src/assets'),
    onDependency: () => {},
  })
  const candidates = new Set<string>()
  for (const [, classes] of markup.matchAll(/class="([^"]*)"/gu))
    for (const each of classes!.split(/\s+/u)) if (each) candidates.add(each.replace(/&amp;/gu, '&'))
  return (
    compiler
      .build([...candidates].sort())
      // The app's faces are files beside its bundle; the tab draws in the design system's own stack.
      .replace(/@font-face\s*\{[^}]*\}\s*/gu, '')
  )
}

test('every component of the catalogue has an example, drawn whole by the window, and the tab is up to date', async () => {
  const components = []
  for (const name of COMPONENT_NAMES) {
    const drawn = drawExample(name)
    // A surface panel does not draw an image's file yet, and says so.
    expect(
      drawn.warnings.filter((warning) => !warning.startsWith('Image:')),
      name,
    ).toEqual([])
    expect(drawn.placeholders, name).toEqual([])
    components.push({
      name,
      since: COMPONENT_CATALOG[name].since,
      props: propRows(name),
      surface: drawn.surface,
      markup: drawn.markup,
      ...(COMPONENT_EXAMPLES[name].height ? { height: COMPONENT_EXAMPLES[name].height } : {}),
    })
  }
  if (UPDATE) {
    const css = await stylesheetFor(components.map((each) => each.markup).join('\n'))
    writeFileSync(OUT, `${JSON.stringify({ catalogId: COMPONENT_CATALOG_ID, components, css }, null, 2)}\n`)
    const built = spawnSync(process.execPath, [join(BUNDLE, 'scripts/build-catalog.mjs'), BUNDLE], { encoding: 'utf8' })
    expect(built.status, built.stderr).toBe(0)
  }
  const written = JSON.parse(readFileSync(OUT, 'utf8')) as { catalogId: unknown; components: unknown }
  expect(
    JSON.stringify({ catalogId: written.catalogId, components: written.components }) ===
      JSON.stringify({ catalogId: COMPONENT_CATALOG_ID, components }),
    `design-system/surfaces/catalogue.json is out of date. ${HOW}`,
  ).toBe(true)
  // The page that the design system serves is built from the file: build a copy and hold the page to it.
  const copy = mkdtempSync(join(tmpdir(), 'catalogue-tab-'))
  try {
    cpSync(BUNDLE, copy, { recursive: true })
    const built = spawnSync(process.execPath, [join(copy, 'scripts/build-catalog.mjs'), copy], { encoding: 'utf8' })
    expect(built.status, built.stderr).toBe(0)
    expect(
      readFileSync(join(copy, 'catalog/index.html'), 'utf8') ===
        readFileSync(join(BUNDLE, 'catalog/index.html'), 'utf8'),
      `design-system/catalog/index.html is out of date. ${HOW}`,
    ).toBe(true)
  } finally {
    rmSync(copy, { recursive: true, force: true })
  }
}, 60_000)
