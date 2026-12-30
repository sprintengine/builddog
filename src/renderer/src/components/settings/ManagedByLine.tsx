import React from 'react'

import { copy } from '../../../../shared/copy'
import type { WindowManagedPolicy } from '../../studio/managedPolicy'
import { LinkButton } from '../ui'

/**
 * The one line that says who switched something off or locked it, under a
 * managed policy (docs/managed-policy.md). When the policy says where people
 * can ask about it (`supportUrl`), the line is a link to that page. `children`
 * replaces the usual sentence where a place has a more exact one.
 */
export function ManagedByLine({
  managed,
  children,
}: {
  managed: WindowManagedPolicy
  children?: string
}): React.JSX.Element {
  const words = children ?? copy.settings.settingsPanel.managedBy(managed.organization)
  const { supportUrl } = managed
  if (!supportUrl) return <>{words}</>
  return (
    <LinkButton size="inherit" ink="quiet" onClick={() => void window.api.openExternal(supportUrl)}>
      {words}
    </LinkButton>
  )
}
