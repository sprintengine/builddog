// The data form of the catalogue's components: the shapes that a surface's
// A2UI 1.0 messages share. The catalogue's A2UI document
// (`components.catalog.json`) is the authority on each component's props.

// Catalogue 7: the data form. A panel that a worker owns is a surface in A2UI
// 1.0: a flat list of components by id, a data model, and bindings into it.
// The catalogue's A2UI document (`components.catalog.json`) is the authority on
// each component's props in this form; these are the shapes that every
// component shares.

/** A JSON Pointer into the surface's data model. A path without a leading `/` is relative to a template's item. */
export type SurfaceDataBinding = { '@path': string }
/** A call of one of the catalogue's functions, run by the client that draws the surface. */
export type SurfaceFunctionCall = { '@call': string; args?: Record<string, unknown>; catalogId?: string }
/** A value given as itself, read from the data model, or computed by a function. */
export type SurfaceDynamic<T> = T | SurfaceDataBinding | SurfaceFunctionCall
/**
 * A list drawn from an array in the data model: `componentId` is drawn once
 * for each item, with paths relative to the item. `key` is a path, relative to
 * the item, whose value identifies the item, so an item keeps its own state
 * when the array is reordered or an item is inserted before it.
 */
export type SurfaceTemplate = { componentId: string; path: string; key: string }
/** A component's children: the ids of other components, or one template. */
export type SurfaceChildList = readonly string[] | SurfaceTemplate
/**
 * What a press does: send an event to the extension's worker, with its
 * context resolved against the data model, or run a function on the client.
 */
export type SurfaceAction =
  | {
      event: {
        name: string
        context?: Record<string, SurfaceDynamic<unknown>>
        userMessage?: SurfaceDynamic<string>
      }
    }
  | { functionCall: SurfaceFunctionCall }
/** A check on a component: a failing one disables a button and marks an input as invalid. */
export type SurfaceCheck = { condition: SurfaceDataBinding | SurfaceFunctionCall; message?: string }
/** One component of a surface. Its other props are its component's, each of which may be bound. */
export type SurfaceComponent = {
  id: string
  component: string
  visible?: SurfaceDynamic<boolean>
  '@checks'?: readonly SurfaceCheck[]
  [prop: string]: unknown
}
/**
 * The functions that change the viewer's own copy of the data model at once
 * and send nothing: `set` writes a value, `toggle` flips a boolean, and
 * `clear` removes the value. A path is relative to a template's item, as a
 * binding's is.
 */
export type SurfaceClientCall =
  | { '@call': 'set'; args: { path: string; value: SurfaceDynamic<unknown> } }
  | { '@call': 'toggle'; args: { path: string } }
  | { '@call': 'clear'; args: { path: string } }
