// The brand in the window: the application icon's dog and nothing else. It is
// the face of the account button while nobody is signed in (owner ruling
// 2026-12-04, keeping the rail), so the window still shows the brand exactly
// once. It used to stand on its own square below Settings at the rail's foot,
// and before that as a wordmark at the top of the sidebar.
//
// Only the dog's head is drawn, never the square tile of the application icon.
// The icon belongs to the operating system's dock and taskbar (owner,
// 2026-12-06). A stable build shows the orange head, and a nightly shows a
// white one (an ink one on a light theme). Both stand on the rail's own canvas.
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

/** The hound, in white when the build is a nightly. Size it with `className` (an icon step). */
export function BrandMark({ identity, className }: { identity: BuildIdentity | null; className: string }) {
  const nightly = identity?.buildChannel === 'nightly'
  return (
    <span data-build={nightly ? 'nightly' : 'stable'} className="flex shrink-0 items-center justify-center">
      <BuildDogMark className={className} channel={nightly ? 'nightly' : 'stable'} />
    </span>
  )
}
