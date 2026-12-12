// Dog sitting at the foot of a chat's transcript, when the person has turned him on
// (Settings ▸ Appearance). He does what the agent does (dogMood.ts), falls
// asleep when the chat has been quiet for a while, and smiles when he is
// petted. Petting him is the only thing that clicking does: he is company, not
// a control, so he has no menu and opens nothing.

import { useCallback, useEffect, useState, type JSX } from 'react'
import { GhostButton } from '../ui/Buttons'
import { copy } from '../../../../shared/copy'
import { DogSprite } from './DogSprite'
import { dogMoodOf } from './dogMood'
import type { TranscriptEntry } from '../panels/agentChat/conversationProjection'

/** How long a quiet chat waits before Dog curls up and sleeps. */
export const DOG_SLEEP_AFTER_MS = 3 * 60_000

export function ChatDog({
  activeTurn,
  awaitingApproval,
  entries,
  scale = 2,
  className,
}: {
  activeTurn: boolean
  awaitingApproval: boolean
  entries: readonly TranscriptEntry[]
  scale?: number
  className?: string
}): JSX.Element {
  const mood = dogMoodOf({ activeTurn, awaitingApproval, entries })
  const [asleep, setAsleep] = useState(false)
  // Each pet is counted, so a second pet during the first plays the smile
  // again from its first frame.
  const [pets, setPets] = useState(0)
  const [petting, setPetting] = useState(false)

  // He wakes as soon as anything happens, and the quiet starts over.
  useEffect(() => {
    setAsleep(false)
    if (mood !== 'waiting-for-input') return
    const timer = setTimeout(() => setAsleep(true), DOG_SLEEP_AFTER_MS)
    return () => clearTimeout(timer)
  }, [mood, pets])

  const pet = useCallback(() => {
    setPets((count) => count + 1)
    setPetting(true)
  }, [])
  const petted = useCallback(() => setPetting(false), [])

  const clip = petting ? 'pet-reaction' : asleep ? 'sleep' : mood
  return (
    <GhostButton
      size="inline"
      tone="ink"
      aria-label={copy.dog.chatDog.petDog}
      onClick={pet}
      data-chat-dog={clip}
      className={className}
    >
      <DogSprite key={petting ? `pet-${pets}` : 'mood'} clip={clip} scale={scale} onClipEnd={petted} />
    </GhostButton>
  )
}
