// `@builddog/surface-reader`: what every BuildDog client runs to draw an
// extension's panel. A panel is a surface in A2UI 1.0 that the extension's
// worker owns; the reader holds it in the client, with its data model, and
// gives the tree that the client's own controls draw (see
// docs/design/extension-surfaces.md).

export { SURFACE_DRAW_BUDGET, SURFACE_ENVELOPE_MAX_MESSAGES, createSurfaceReader } from './reader.js'
export type { SurfaceReader, SurfaceReaderOptions, SurfaceReceived, SurfaceView } from './reader.js'
export type { SurfaceChatQuote, SurfaceChatTarget, SurfaceFileTarget } from './functions.js'
export { SURFACE_MESSAGE_LIMITS } from './messages.js'
export type { SurfaceActionMessage, SurfaceApplied, SurfaceServerMessage } from './messages.js'
export { BASIC_CATALOG_ID, createBasicCatalogTranslator, translateBasicComponent } from './basic-catalog.js'
export type { BasicCatalogCopy } from './basic-catalog.js'
