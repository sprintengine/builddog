import { useEffect, useMemo, useState, type ReactElement } from 'react'

import { holdMachineFrameStudio } from '../../studio/extensionFrameStudio'
import {
  followJoinedFrame,
  joinedFrameChosen,
  joinedFrameNavId,
  useJoinedFrameDoor,
  type JoinedFrameShown,
} from '../../modules/joined-frame-doors'
import { ExtensionDoorPage } from './ExtensionDoorPage'
import { ExtensionSurfaceMount, type JoinedFrameNav, type MachineSurface } from './ExtensionSurfaceMount'

// One frame door, shown once whichever servers have it, for a door whose
// worker sets its sidebar list (joined-frame-doors.ts). The sidebar holds
// every server's rows, joined. The page is one server's at a time: the server
// of the row that the person chose, or the lead's until a row is chosen. The
// window's own server's page is drawn as any of its own doors is, and another
// machine's is drawn from that machine's Studio, where the window stages its
// frames (as machine-doors.tsx draws a machine's frame door).

export function JoinedFrameDoor({
  extensionKey,
  doorId,
  title,
  surfaceId,
  onRail,
  openDoor,
}: {
  extensionKey: string
  doorId: string
  title: string
  surfaceId: string
  onRail: boolean
  /** Open another door of the same extension, as this window registered it. */
  openDoor: (doorId: string) => boolean
}): ReactElement {
  const shown = useJoinedFrameDoor(surfaceId)
  return (
    <ExtensionDoorPage extensionKey={extensionKey} doorId={doorId} title={title} surfaceId={surfaceId} onRail={onRail}>
      {shown ? (
        <JoinedFramePage
          // Another server's page is another frame.
          key={shown.route}
          shown={shown}
          extensionKey={extensionKey}
          doorId={doorId}
          title={title}
          surfaceId={surfaceId}
          openDoor={openDoor}
        />
      ) : (
        <div className="h-full" aria-busy="true" />
      )}
    </ExtensionDoorPage>
  )
}

function JoinedFramePage({
  shown,
  extensionKey,
  doorId,
  title,
  surfaceId,
  openDoor,
}: {
  shown: JoinedFrameShown
  extensionKey: string
  doorId: string
  title: string
  surfaceId: string
  openDoor: (doorId: string) => boolean
}): ReactElement | null {
  const { route, name, own } = shown
  const joinedNav = useMemo<JoinedFrameNav>(
    () => ({
      navId: joinedFrameNavId(surfaceId, route),
      follow: (selected) => followJoinedFrame(surfaceId, route, selected),
      chosen: () => joinedFrameChosen(surfaceId, route),
    }),
    [surfaceId, route],
  )
  const [machine, setMachine] = useState<MachineSurface | null>(null)
  useEffect(() => {
    if (own) return
    const studio = holdMachineFrameStudio({ route, name })
    setMachine({ studio, title, openDoor })
    return () => studio.release()
  }, [own, route, name, title, openDoor])
  if (own) return <ExtensionSurfaceMount extensionKey={extensionKey} point="doors" id={doorId} joinedNav={joinedNav} />
  if (!machine) return null
  return (
    <ExtensionSurfaceMount
      extensionKey={extensionKey}
      point="doors"
      id={doorId}
      machine={machine}
      joinedNav={joinedNav}
    />
  )
}
