import { useEffect, useRef, useState } from 'react'

import portrait from '../../../../../resources/brand/mascot/portrait-16.png'
import { useWorkspaceStore } from '../../store/workspaceStore'
import { showToast } from '../../store/toastStore'
import { openDogChat, tellStudioDogIs, windowOpensDog } from '../../studio/dogChat'
import { IconButton, Tooltip } from '../ui'
import { copy } from '../../../../shared/copy'

// Dog's face on the app rail, under Extensions, while Dog is on (Settings ▸
// Appearance): the way into his chat. It stands on the rail rather than in the
// chat list's header, so it is there with the chat list hidden too, and it is
// drawn as a rail square, the same size as the glyphs above it. The first click makes the chat on the window's own
// BuildDog, and every click after it opens the same chat. A BuildDog from
// before Dog serves no chat for him, and a window that is not the owner's is
// refused his chat, so the button is not shown in either.
//
// Once his chat is open, it is selected as a click on its row selects it
// (`onSelect`), which also puts New chat away. Opening alone does not: the
// window parks New chat only when its active chat changes from one chat to
// another, so a first press from an empty window, or a press while New chat
// sits over his chat, left New chat in front of him.
export function DogSidebarButton({ onSelect }: { onSelect: (layerId: string) => void }) {
  const on = useWorkspaceStore((s) => s.appSettings.appearance.dog)
  const [served, setServed] = useState(false)
  const [opening, setOpening] = useState(false)

  useEffect(() => {
    if (!on) return
    let live = true
    void windowOpensDog().then((serves) => {
      if (live) setServed(serves)
    })
    return () => {
      live = false
    }
  }, [on])

  // The switch is the window's own, and the BuildDog has to know it too, since
  // it refuses `dog.message` while Dog is off. A change is always passed on.
  // At start only "on" is, so that a window whose Dog is off does not turn off
  // the Dog that another window turned on.
  const told = useRef<boolean | null>(null)
  useEffect(() => {
    if (on !== told.current && (told.current !== null || on)) tellStudioDogIs(on)
    told.current = on
  }, [on])

  if (!on || !served) return null

  const open = async () => {
    setOpening(true)
    try {
      const opened = await openDogChat()
      if (opened) onSelect(opened)
      else showToast({ tone: 'error', title: copy.dog.dogSidebarButton.dogsChatDidNotOpen })
    } catch (error) {
      showToast({
        tone: 'error',
        title: copy.dog.dogSidebarButton.dogsChatDidNotOpen,
        description: error instanceof Error ? error.message : String(error),
      })
    } finally {
      setOpening(false)
    }
  }

  return (
    <Tooltip content={copy.dog.dogSidebarButton.dog} placement="right" wrapperClassName="flex">
      <IconButton
        size="lg"
        aria-label={copy.dog.dogSidebarButton.openDogChat}
        busy={opening}
        onClick={() => void open()}
        className="app-no-drag"
      >
        <img src={portrait} alt="" draggable={false} className="icon-lg [image-rendering:pixelated]" />
      </IconButton>
    </Tooltip>
  )
}
