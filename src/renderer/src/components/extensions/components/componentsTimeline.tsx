// A surface panel's Timeline (catalogue 10), drawn with the app's own. The
// selection is the panel's or the window's, by the edit protocol, as a Tree's
// is; which branches are folded is this viewer's own and is not reported.

import type { JSX } from 'react'

import type { TimelineItemData } from '../../../../../../packages/extension-sdk/src/components/catalog'
import type { ComponentNode } from '../../../../../../packages/extension-sdk/src/components/tree'
import { Timeline, type TimelineLayout } from '../../ui/Timeline'
import { ComponentIcon } from './componentIcons'
import { useHostValue } from './componentValue'
import { callbackOf, editAckOf, MAX_HEIGHT_PX, useComponents } from './componentsContext'

const NO_ITEMS: TimelineItemData[] = []
const renderIcon = (name: string): JSX.Element => <ComponentIcon name={name} />

export function TimelineView({ node }: { node: ComponentNode; path: string }): JSX.Element {
  const view = useComponents()
  const selection = useHostValue<string>({
    value: typeof node.props.selected === 'string' ? node.props.selected : undefined,
    defaultValue: typeof node.props.defaultSelected === 'string' ? node.props.defaultSelected : undefined,
    fallback: '',
    acked: editAckOf(node),
    callback: callbackOf(node.props.onSelect),
    send: (callback, key, edit) => view.send(callback, [{ key }], edit),
  })
  const max = MAX_HEIGHT_PX[String(node.props.maxHeight ?? 'none')]
  return (
    <Timeline
      label={String(node.props.label ?? '')}
      items={(node.props.items as TimelineItemData[] | undefined) ?? NO_ITEMS}
      selected={selection.value}
      onSelect={(key) => {
        if (!view.inert && !selection.readOnly) selection.change(key)
      }}
      layout={(node.props.layout as TimelineLayout | undefined) ?? 'auto'}
      follow={node.props.follow === true}
      {...(max === undefined ? {} : { maxHeight: max })}
      renderIcon={renderIcon}
    />
  )
}
