// `@builddog/extension-sdk/surfaces`: a panel that the extension's worker owns
// as an A2UI 1.0 surface, and that every BuildDog client draws with its own
// controls. The worker writes the panel's layout once, with the builders here
// or with JSX for them, keeps its data in a shared model for each workspace
// and a view model for each viewer, and handles the named actions that
// viewers send. No code of the extension runs in a client.
//
//   import { action, bind, definePanel, each, Heading, List, ListItem, Stack } from '@builddog/extension-sdk/surfaces'
//
//   const tasks = definePanel({
//     id: 'tasks',
//     layout: Stack({ gap: 'md', children: [
//       Heading({ text: 'Tasks' }),
//       List({ label: 'Tasks', children: each('/tasks', 'id', ListItem({
//         title: bind('title'),
//         onPress: action('task.open', { context: { id: bind('id') } }),
//       })) }),
//     ] }),
//     load: () => ({ tasks: [] }),
//     actions: { 'task.open': ({ context, view }) => view.set('/view/open', context.id) },
//   })
//
//   export function activate(studio) {
//     studio.registerPanels([tasks])
//   }
//
// See the guide's components topic, and docs/design/extension-surfaces.md in
// the BuildDog repository for the contract.

export * from './components.js'
export {
  action,
  bind,
  call,
  clear,
  compileLayout,
  each,
  isSurfaceNode,
  set,
  SurfaceLayoutError,
  toggle,
  type Dynamic,
  type SurfaceActionInput,
  type SurfaceBuilder,
  type SurfaceCheckableProps,
  type SurfaceCheckInput,
  type SurfaceChildren,
  type SurfaceCommonProps,
  type SurfaceEach,
  type SurfaceLayout,
  type SurfaceMixedContent,
  type SurfaceNode,
  type SurfaceTextContent,
} from './layout.js'
export {
  definePanel,
  surfaceIdOf,
  SURFACE_PANEL_LIMITS,
  type SurfaceActionEvent,
  type SurfaceActionHandler,
  type SurfaceEdit,
  type SurfaceInvoker,
  type SurfaceModel,
  type SurfaceOpening,
  type SurfacePanel,
  type SurfacePanelDefinition,
  type SurfacePanelServer,
  type SurfaceViewer,
  type SurfaceViewWriter,
} from './panel.js'
export type { JsonObject, SurfacePatch } from './model.js'
export { SURFACE_MESSAGE_SIZE_LIMITS } from './measure.js'
export type { SurfaceDown, SurfaceMessage, SurfaceUp } from './envelope.js'
export { Fragment, jsx, jsxs, jsxDEV } from './jsx-runtime.js'
export type { JSX } from './jsx-runtime.js'
export type {
  SurfaceAction,
  SurfaceCheck,
  SurfaceComponent,
  SurfaceDataBinding,
  SurfaceFunctionCall,
} from '../components/types.js'
export { COMPONENT_CATALOG_ID } from '../components/surface-catalog.js'
