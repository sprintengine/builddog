// `@builddog/extension-sdk/surfaces/jsx-runtime`: JSX as syntax for the
// layout builders (components.ts). It runs in the worker and makes the same
// components that calling the builders makes: no React and no DOM.
//
//   /** @jsxImportSource @builddog/extension-sdk/surfaces */
//   const layout = (
//     <Stack gap="md">
//       <Heading>{bind('/title')}</Heading>
//       <Button onPress={action('task.add')}>Add</Button>
//     </Stack>
//   )
//
// A component's JSX children are its `children` prop: its text, the
// components it holds, or one `each(...)` template.

import { fragment, type SurfaceBuilder, type SurfaceFragment, type SurfaceNode } from './layout.js'

/** JSX's fragment: its children take its place in the component that holds it. */
export const Fragment = (props: { children?: unknown }): SurfaceFragment => fragment(props.children)

export function jsx(
  type: SurfaceBuilder<Record<string, unknown>> | typeof Fragment,
  props: Record<string, unknown>,
  key?: unknown,
): SurfaceNode | SurfaceFragment {
  if (key !== undefined)
    throw new TypeError('A layout names a component with id, not key: a key is for the items of a template.')
  if (type === Fragment) return fragment(props.children)
  if (typeof type !== 'function' || typeof (type as { component?: unknown }).component !== 'string')
    throw new TypeError('A layout is made of the catalogue components of @builddog/extension-sdk/surfaces.')
  return type(props)
}

export { jsx as jsxs, jsx as jsxDEV }

/** The JSX namespace TypeScript checks a layout's JSX with (`jsxImportSource`). */
export declare namespace JSX {
  type Element = SurfaceNode
  // No lowercase tags: a layout draws no HTML.
  type IntrinsicElements = Record<never, never>
  type ElementChildrenAttribute = { children: unknown }
}
