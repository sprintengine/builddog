// Writes `src/surfaces/components.ts`: one typed builder for each component
// of the catalogue, and the arguments of each of its functions, from the
// catalogue's A2UI document. The drift test in generated-reference.test.ts
// keeps the file equal to what this writes; run it with
// UPDATE_EXTENSION_REFERENCE=1 to rewrite the file.

import { componentsCatalogDocument } from '../src/components/surface-catalog.js'

type Schema = Record<string, unknown>

const COMMON = 'common_types.json#/$defs/'

/** A JSON Schema of the catalogue as a TypeScript type. */
function typeOf(schema: Schema): string {
  const ref = schema.$ref
  if (typeof ref === 'string') {
    if (ref.startsWith(COMMON)) {
      const name = ref.slice(COMMON.length)
      switch (name) {
        case 'DynamicString':
          return 'Dynamic<string>'
        case 'DynamicNumber':
          return 'Dynamic<number>'
        case 'DynamicBoolean':
          return 'Dynamic<boolean>'
        case 'DynamicValue':
          return 'Dynamic<JsonValue>'
        case 'DataBinding':
          return 'SurfaceDataBinding'
        case 'FunctionCall':
          return 'SurfaceFunctionCall'
        case 'Action':
          return 'SurfaceActionInput'
        case 'ComponentId':
          return 'string'
      }
      throw new Error(`The generator does not know the common type ${name}.`)
    }
    if (ref.startsWith('#/$defs/')) return ref.slice('#/$defs/'.length)
    throw new Error(`The generator does not know the reference ${ref}.`)
  }
  const choices = (schema.oneOf ?? schema.anyOf) as Schema[] | undefined
  if (choices) {
    // A prop given as itself, bound or computed.
    const refs = choices.map((each) => each.$ref)
    if (choices.length === 3 && refs[1] === `${COMMON}DataBinding` && refs[2] === `${COMMON}FunctionCall`)
      return `Dynamic<${typeOf(choices[0]!)}>`
    return union(choices.map(typeOf))
  }
  if (Array.isArray(schema.enum)) return union(schema.enum.map((each) => JSON.stringify(each)))
  if (schema.const !== undefined) return JSON.stringify(schema.const)
  switch (schema.type) {
    case 'string':
      return 'string'
    case 'number':
    case 'integer':
      return 'number'
    case 'boolean':
      return 'boolean'
    case 'null':
      return 'null'
    case 'array':
      return `ReadonlyArray<${typeOf(schema.items as Schema)}>`
    case 'object': {
      const properties = schema.properties as Record<string, Schema> | undefined
      if (!properties) {
        const item = schema.additionalProperties
        return `Readonly<Record<string, ${typeof item === 'object' && item ? typeOf(item as Schema) : 'JsonValue'}>>`
      }
      const required = new Set((schema.required as string[] | undefined) ?? [])
      const fields = Object.entries(properties).map(
        ([name, each]) => `${name}${required.has(name) ? '' : '?'}: ${typeOf(each)}`,
      )
      return `{ ${fields.join('; ')} }`
    }
  }
  throw new Error(`The generator does not know the schema ${JSON.stringify(schema).slice(0, 200)}.`)
}

function union(types: string[]): string {
  return [...new Set(types)].join(' | ')
}

/** The source of `src/surfaces/components.ts`. */
export function surfaceBuildersSource(): string {
  const document = componentsCatalogDocument() as {
    catalogId: string
    components: Record<string, Schema>
    functions: Record<string, Schema>
    $defs: Record<string, Schema>
  }
  const lines: string[] = [
    `// The components of the catalogue ${document.catalogId}, as builder functions for a`,
    '// layout that a worker writes (layout.ts), and the arguments of each of its',
    "// functions. Generated from the catalogue's A2UI document by",
    '// test/surface-builders.codegen.ts: never edit it by hand. Run',
    '// `UPDATE_EXTENSION_REFERENCE=1 npx vitest run packages/extension-sdk/test/generated-reference.test.ts`',
    '// to write it again.',
    '',
    '__TYPES__',
    "import type { JsonValue } from '../json-value.js'",
    'import {',
    '  component,',
    '  type Dynamic,',
    '  type SurfaceActionInput,',
    '  type SurfaceBuilder,',
    '  type SurfaceCheckableProps,',
    '  type SurfaceChildren,',
    '  type SurfaceCommonProps,',
    '  type SurfaceMixedContent,',
    '  type SurfaceTextContent,',
    "} from './layout.js'",
    '',
  ]
  for (const [name, schema] of Object.entries(document.$defs)) {
    if (name === 'anyComponent' || name === 'anyFunction' || name === 'ChildList') continue
    lines.push(`export type ${name} = ${typeOf(schema)}`, '')
  }
  for (const [name, definition] of Object.entries(document.components)) {
    const parts = definition.allOf as Schema[]
    const checkable = parts.some((part) => part.$ref === `${COMMON}Checkable`)
    const own = parts.at(-1) as { properties: Record<string, Schema>; required?: string[] }
    const required = new Set(own.required ?? [])
    const text = Object.hasOwn(own.properties, 'text')
    const children = Object.hasOwn(own.properties, 'children')
    const fields: string[] = []
    for (const [prop, schema] of Object.entries(own.properties)) {
      // Its type is its builder; `visible` and `id` are in the common props.
      if (prop === 'component' || prop === 'visible' || prop === 'children' || prop === 'text') continue
      // The A2UI component id; a prop of the same name cannot be given.
      if (prop === 'id') continue
      fields.push(`  ${prop}${required.has(prop) ? '' : '?'}: ${typeOf(schema)}`)
    }
    if (text)
      fields.push('  /** The text that it holds; JSX children do as well. */', '  text?: Dynamic<string> | number')
    const content =
      text && children ? 'SurfaceMixedContent' : text ? 'SurfaceTextContent' : children ? 'SurfaceChildren' : null
    if (content) fields.push(`  children?: ${content}`)
    const bases = ['SurfaceCommonProps', ...(checkable ? ['SurfaceCheckableProps'] : [])].join(' & ')
    lines.push(
      `export type ${name}Props = ${bases} & {`,
      ...fields,
      '}',
      `/** ${String(definition.description ?? '')} */`,
      `export const ${name}: SurfaceBuilder<${name}Props> = component('${name}')`,
      '',
    )
  }
  lines.push(
    '/** The arguments of each function of the catalogue, for `call(name, args)`. */',
    'export type SurfaceFunctionArgs = {',
  )
  for (const [name, definition] of Object.entries(document.functions)) {
    const args = (definition.properties as Record<string, Schema>).args!
    lines.push(`  ${name}: ${typeOf(args)}`)
  }
  lines.push('}', '')
  const body = lines.join('\n')
  // The common types that the props name, and only those.
  const used = ['SurfaceDataBinding', 'SurfaceFunctionCall'].filter((name) =>
    new RegExp(`\\b${name}\\b`, 'u').test(body.replace('__TYPES__', '')),
  )
  return body.replace(
    '__TYPES__',
    used.length > 0 ? `import type { ${used.join(', ')} } from '../components/types.js'` : '',
  )
}

/** The markers between which `src/surfaces/index.ts` lists what `components.ts` exports. */
export const SURFACE_BUILDERS_EXPORT_MARKERS = {
  open: '// generated:surface-builders-exports:start',
  close: '// generated:surface-builders-exports:end',
} as const

/**
 * The export list of `src/surfaces/index.ts` for `components.ts`, by name,
 * since the packed SDK's check reads names and refuses `export *`.
 */
export function surfaceBuildersExportBlock(): string {
  const document = componentsCatalogDocument() as {
    components: Record<string, Schema>
    $defs: Record<string, Schema>
  }
  const values = Object.keys(document.components)
  const types = [
    ...Object.keys(document.$defs).filter((name) => !['anyComponent', 'anyFunction', 'ChildList'].includes(name)),
    ...values.map((name) => `${name}Props`),
    'SurfaceFunctionArgs',
  ]
  const names = [...values.map((name) => name), ...types.map((name) => `type ${name}`)].sort((a, b) =>
    a.replace(/^type /u, '').localeCompare(b.replace(/^type /u, '')),
  )
  return `export { ${names.join(', ')} } from './components.js'`
}
