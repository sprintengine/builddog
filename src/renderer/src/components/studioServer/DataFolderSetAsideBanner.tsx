import { useEffect, useState } from 'react'

import { GhostButton } from '../ui'
import { Banner } from '../ui/Banner'
import { copy } from '../../../../shared/copy'

// Said once, in the first window to ask, when this start found a data folder
// an older build wrote: it was moved aside, under a dated name beside it, and
// the app started on an empty one. The diagnostics log says it too.

export function DataFolderSetAsideBanner() {
  const [path, setPath] = useState<string | null>(null)
  useEffect(() => {
    if (typeof window.api?.dataFolderSetAside !== 'function') return
    let cancelled = false
    void window.api
      .dataFolderSetAside()
      .then((setAside) => {
        if (!cancelled) setPath(setAside)
      })
      .catch(() => undefined)
    return () => {
      cancelled = true
    }
  }, [])
  if (!path) return null
  return (
    <Banner
      tone="warn"
      message={copy.studioServer.dataFolderSetAsideBanner.message(path)}
      action={
        <GhostButton onClick={() => setPath(null)}>{copy.studioServer.dataFolderSetAsideBanner.dismiss}</GhostButton>
      }
    />
  )
}
