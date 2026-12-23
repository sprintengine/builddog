import { componentsCatalogDocument } from '../../../packages/extension-sdk/src/components/surface-catalog'
import { copy } from '../../shared/copy'

// What an agent is told of BuildDog's components catalogue, read from the
// catalogue's own A2UI document, so that it never drifts from what the reader
// checks: the components' names, each one's props with the values that it
// takes, and a hint beside an error that names a component or a prop.

type Schema = Record<string, unknown>

const isRecord = (value: unknown): value is Schema =>
  value !== null && typeof value === 'object' && !Array.isArray(value)

/** What only an extension's panel may draw: an agent asks for a secret with `secret.ask`. */
const NOT_FOR_AGENTS: ReadonlySet<string> = new Set(['SecretField'])

/** Props that every component takes, which a summary of one component leaves out. */
const COMMON_PROPS: ReadonlySet<string> = new Set(['component', 'id', 'visible', 'accessibility', 'weight'])

/** A short word for what a prop of the A2UI document takes. */
// not-copy-block: the words of a prop summary that only a chat's agent reads, as `surface.check` answers it.
function kindOf(schema: unknown): string {
  if (!isRecord(schema)) return 'a value'
  const ref = typeof schema.$ref === 'string' ? schema.$ref : ''
  if (ref.endsWith('/DynamicString')) return 'text'
  if (ref.endsWith('/DynamicBoolean')) return 'true or false'
  if (ref.endsWith('/DynamicNumber')) return 'a number'
  if (ref.endsWith('/Action')) return 'an action'
  if (ref.endsWith('/ChildList')) return 'component ids, or a template'
  if (ref.endsWith('/Checks') || ref.endsWith('/CheckRule')) return 'checks'
  const choices = Array.isArray(schema.oneOf) ? schema.oneOf : null
  if (choices) {
    // A constrained prop is its own schema, a binding, or a call: the first says what it takes.
    const own = choices.find((choice) => !(isRecord(choice) && typeof choice.$ref === 'string'))
    if (own !== undefined) return kindOf(own)
  }
  if (Array.isArray(schema.enum)) return schema.enum.map((value) => JSON.stringify(value)).join(' | ')
  if ('const' in schema) return JSON.stringify(schema.const)
  if (schema.type === 'array') return 'a list'
  if (schema.type === 'object') return 'an object'
  if (typeof schema.type === 'string') return `a ${schema.type}`
  return 'a value'
}

type ComponentProps = ReadonlyArray<{ name: string; kind: string; required: boolean }>

let cached: { names: string[]; props: Map<string, ComponentProps> } | null = null

function catalogue(): { names: string[]; props: Map<string, ComponentProps> } {
  if (cached) return cached
  const components = componentsCatalogDocument().components as Record<string, Schema>
  const props = new Map<string, ComponentProps>()
  for (const [name, definition] of Object.entries(components)) {
    if (NOT_FOR_AGENTS.has(name)) continue
    const parts = Array.isArray(definition.allOf) ? definition.allOf : [definition]
    const own: Array<{ name: string; kind: string; required: boolean }> = []
    for (const part of parts) {
      if (!isRecord(part) || !isRecord(part.properties)) continue
      const required = new Set(Array.isArray(part.required) ? part.required : [])
      for (const [prop, schema] of Object.entries(part.properties)) {
        if (COMMON_PROPS.has(prop)) continue
        own.push({ name: prop, kind: kindOf(schema), required: required.has(prop) })
      }
    }
    props.set(name, own)
  }
  cached = { names: [...props.keys()], props }
  return cached
}

/** The names of the catalogue's components, in its order. */
export function surfaceComponentNames(): readonly string[] {
  return catalogue().names
}

/** The props of one component as one line each: its name, what it takes, and whether it is required; null for no such component. */
export function describeSurfaceComponent(name: string): string[] | null {
  const props = catalogue().props.get(name)
  if (!props) return null
  return props.map((prop) => `${prop.name}${prop.required ? ' (required)' : ''}: ${prop.kind}`)
}

/**
 * The reader's refusal with what would fix it beside it: a component that
 * the catalogue lacks gets the catalogue's names, and a prop that a component
 * does not take gets the props that it does take.
 */
export function withCatalogueHint(error: string): string {
  const said = copy.server.agentSurfaces
  if (/Unknown component type/u.test(error)) return `${error} ${said.catalogueHas(surfaceComponentNames().join(', '))}`
  const unknown = /component '([A-Za-z]+)' \([^)]*\): [^:]*: Unrecognized key/u.exec(error)
  const props = unknown ? catalogue().props.get(unknown[1]!) : undefined
  if (unknown && props) return `${error} ${said.componentTakes(unknown[1]!, props.map((prop) => prop.name).join(', '))}`
  return error
}
