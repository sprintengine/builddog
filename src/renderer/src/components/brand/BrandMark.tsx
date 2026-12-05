// The brand in the window: the application icon's dog and nothing else. It is
// the face of the account button while nobody is signed in (owner ruling
// 2026-12-04, keeping the rail), so the window still shows the brand exactly
// once. It used to stand on its own square below Settings at the rail's foot,
// and before that as a wordmark at the top of the sidebar.
//
// A nightly build wears the icon's night ground behind the dog: a small
// rounded tile, the same square the nightly application icon is drawn on. A
// stable build wears no ground at all, and the dog stands on the rail's own
// canvas, the way the stable icon's dog stands on its dark card.
//
// It says what the BUILD is, never what the updater follows. Main reads both
// (`AppUpdateState.buildChannel` from the version it was cut with, `channel`
// from the person's pick in Settings). The renderer does not parse the version
// itself, so a nightly that was switched to stable is still drawn as a nightly
// until the stable update actually installs over it.

import { useEffect, useState } from 'react'
import type { AppUpdateState } from '../../../../shared/electron-api'
import BuildDogMark from './BuildDogMark'

export type BuildIdentity = Pick<AppUpdateState, 'version' | 'channel' | 'buildChannel'>

/** The build identity main reports, or null until it answers (and in a window without an updater). */
export function useBuildIdentity(): BuildIdentity | null {
  const [identity, setIdentity] = useState<BuildIdentity | null>(null)
  useEffect(() => {
    const api = typeof window === 'undefined' ? null : window.api
    if (!api || typeof api.updateGetState !== 'function') return
    let cancelled = false
    void api
      .updateGetState()
      .then((state) => {
        if (!cancelled) setIdentity(state)
      })
      .catch(() => undefined)
    // An update that installs changes the version that the account menu names.
    const unsubscribe =
      typeof api.onUpdateStateChanged === 'function' ? api.onUpdateStateChanged((state) => setIdentity(state)) : null
    return () => {
      cancelled = true
      unsubscribe?.()
    }
  }, [])
  return identity
}

/**
 * The hound, on the night tile (and in lavender) when the build is a nightly. `tileClassName`
 * sizes the tile (a control step), and `className` sizes the dog (an icon step).
 */
export function BrandMark({
  identity,
  className,
  tileClassName,
}: {
  identity: BuildIdentity | null
  className: string
  tileClassName: string
}) {
  if (identity?.buildChannel === 'nightly') {
    return (
      <span
        data-build="nightly"
        className={`brand-night-tile flex shrink-0 items-center justify-center rounded-sm ${tileClassName}`}
      >
        <BuildDogMark className={className} channel="nightly" />
      </span>
    )
  }
  return (
    <span data-build="stable" className="flex shrink-0 items-center justify-center">
      <BuildDogMark className={className} />
    </span>
  )
}
