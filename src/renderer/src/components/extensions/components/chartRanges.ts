// The values that a Chart has to fit, and the range that the charts of one
// `scaleGroup` share. It is read from the whole tree, because the charts of a
// group can be anywhere in the panel, and can come from different machines.

import type { ComponentNode } from '../../../../../../packages/extension-sdk/src/components/tree'
import { isNode, textProp } from './componentsContext'
import type { ComponentsTree } from './componentsViewTypes'

export type ChartRange = { low: number; high: number }
export type ChartDatum = Record<string, string | number | null>
/** What one series covers in one record, from its lower to its upper value; null where it has none. */
export type ChartSpan = readonly [number, number] | null

export function valueOf(datum: ChartDatum, key: string): number | null {
  const value = datum[key]
  return typeof value === 'number' ? value : null
}

/** Each record's series, piled on each other when the chart is stacked. */
export function chartLayers(node: ComponentNode): ChartSpan[][] {
  const { kind, stacked, data, series } = node.props
  const piled = stacked === true && (kind === 'bar' || kind === 'area')
  return ((data ?? []) as ChartDatum[]).map((datum) => {
    let up = 0
    let down = 0
    return ((series ?? []) as { key: string }[]).map((each) => {
      const value = valueOf(datum, each.key)
      if (!piled) return value === null ? null : ([0, value] as const)
      const amount = value ?? 0
      const from = amount >= 0 ? up : down
      const to = from + amount
      if (amount >= 0) up = to
      else down = to
      return [from, to] as const
    })
  })
}

/** The lowest and the highest value, with zero. */
export function rangeOf(layers: ChartSpan[][], from: ChartRange = { low: 0, high: 0 }): ChartRange {
  let { low, high } = from
  for (const row of layers)
    for (const span of row) {
      if (!span) continue
      low = Math.min(low, span[0], span[1])
      high = Math.max(high, span[0], span[1])
    }
  return { low, high }
}

/** The group whose scale a chart shares, or undefined. Values of different units never share one. */
export function chartGroup(node: ComponentNode): string | undefined {
  const group = textProp(node.props.scaleGroup)
  return group && JSON.stringify([group, node.props.unit ?? null])
}

export function chartRangesOf(tree: ComponentsTree | null): ReadonlyMap<string, ChartRange> {
  const ranges = new Map<string, ChartRange>()
  const visit = (node: ComponentNode): void => {
    const group = node.type === 'Chart' ? chartGroup(node) : undefined
    if (group) ranges.set(group, rangeOf(chartLayers(node), ranges.get(group)))
    for (const child of node.children) if (isNode(child)) visit(child)
  }
  if (tree && tree.type !== 'Unsupported') visit(tree)
  return ranges
}
