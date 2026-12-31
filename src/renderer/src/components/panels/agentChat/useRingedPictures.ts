import { useCallback, useEffect, useMemo, useRef, useState } from 'react'

import { commentedPictures, isMarkedCopy, type CommentedPicture } from '../../../../../shared/chat-quotes'
import { MAX_ATTACHMENTS_PER_TURN } from '../../../../../shared/conversation-attachments'
import type { ConversationImageAttachment } from '../../../../../shared/conversation-runtime'
import { readRingedPicture } from './imageAttachments'

// The pictures that the draft's comments are on, as they go with the message:
// a copy of each with a ring at every spot, so that the agent sees what the
// comment points at. They are made as the comments are, so that a send seldom
// waits for one, and are worked out from the draft alone: a comment that is
// taken out takes its ring with it. They are not in the composer's strip, since
// the person did not attach them and the comment's chip is there.

/** How long a picture has to be found and drawn before its comments go as words alone. */
export const RINGED_PICTURE_MS = 10_000

/**
 * What came of making one: the copy, null for a picture that no copy can be
 * made of, or that the picture was not found, which it may be later: a chat
 * that was just opened is still reading the ones that it shows.
 */
type Made = ConversationImageAttachment | 'missing' | null

export type RingedPictures = {
  /** The composer's own pictures with the marked ones after them, as the message carries them. */
  carried: ConversationImageAttachment[]
  /** A picture was drawn: a missing one that it turns out to be is made now. */
  lookDrawn: () => void
  /** A send was pressed: whatever is missing is looked for once more, and the send waits for it. */
  lookAgain: () => void
}

export function useRingedPictures(input: {
  draft: string
  /** Whether the chat's agent takes pictures. */
  enabled: boolean
  attachments: ConversationImageAttachment[]
  setAttachments: (update: (current: ConversationImageAttachment[]) => ConversationImageAttachment[]) => void
  /** Where the picture of a comment is, by its key, when this window has it on hand. */
  drawn: (key: string) => string | null
  /** Where it is when it has to be asked for; null when it is not to be found. */
  find: (key: string) => Promise<string | null>
  /** Counts one as on its way into the message, so that a send waits for it. */
  track: (work: Promise<void>) => Promise<void>
}): RingedPictures {
  const { draft, enabled, attachments, setAttachments, track } = input
  const pictures = useMemo(() => commentedPictures(draft), [draft])
  // What was made of each, by what it shows.
  const [made, setMade] = useState<ReadonlyMap<string, Made>>(() => new Map())
  const making = useRef(new Set<string>())
  const latest = useRef({ ...input, pictures, made })
  latest.current = { ...input, pictures, made }
  const make = useCallback(
    (picture: CommentedPicture) => {
      if (making.current.has(picture.markKey)) return
      making.current.add(picture.markKey)
      const { drawn, find } = latest.current
      void track(
        makeRinged(picture, async (key) => drawn(key) ?? (await find(key)) ?? drawn(key)).then((result) => {
          making.current.delete(picture.markKey)
          setMade((current) => new Map(current).set(picture.markKey, result))
        }),
      )
    },
    [track],
  )

  // A message that comes back to the composer (refused, taken out of the
  // queue, or edited) brings its marked copies as pictures it carried. Each
  // goes back to being the comment's, and leaves the strip.
  useEffect(() => {
    if (!attachments.length) return
    const back = attachments.filter(({ name }) => pictures.some((picture) => isMarkedCopy(name, picture)))
    if (!back.length) return
    // One made for other comments than the draft now has is out of date, and only leaves.
    const kept = pictures.flatMap(({ markKey, imageName }) => {
      const image = back.find(({ name }) => name === imageName)
      return image ? [[markKey, image] as const] : []
    })
    if (kept.length) setMade((current) => new Map([...current, ...kept]))
    setAttachments((current) => current.filter((each) => !back.includes(each)))
  }, [pictures, attachments, setAttachments])

  useEffect(() => {
    if (!enabled) return
    // A picture given back in this same pass is not drawn again.
    const wanted = pictures.filter(
      ({ markKey, imageName }) => !made.has(markKey) && !attachments.some(({ name }) => name === imageName),
    )
    for (const picture of wanted) make(picture)
  }, [enabled, pictures, made, attachments, make])

  const look = useCallback(
    (onlyDrawn: boolean) => {
      const { enabled, pictures, made, drawn } = latest.current
      if (!enabled) return
      for (const picture of pictures)
        if (made.get(picture.markKey) === 'missing' && (!onlyDrawn || drawn(picture.key))) make(picture)
    },
    [make],
  )
  const lookDrawn = useCallback(() => look(true), [look])
  const lookAgain = useCallback(() => look(false), [look])

  // One that no comment wants any more is let go of. One that no copy could be
  // made of is tried again the next time that its comment is written.
  useEffect(() => {
    const wanted = new Set(pictures.map(({ markKey }) => markKey))
    setMade((current) =>
      [...current.keys()].every((key) => wanted.has(key))
        ? current
        : new Map([...current].filter(([key]) => wanted.has(key))),
    )
  }, [pictures])

  const carried = useMemo(() => {
    const ringed = enabled
      ? pictures.flatMap(({ markKey }) => {
          const image = made.get(markKey)
          return image && image !== 'missing' ? [image] : []
        })
      : []
    const room = Math.max(0, MAX_ATTACHMENTS_PER_TURN - attachments.length)
    return ringed.length && room ? [...attachments, ...ringed.slice(0, room)] : attachments
  }, [enabled, pictures, made, attachments])
  return useMemo(() => ({ carried, lookDrawn, lookAgain }), [carried, lookDrawn, lookAgain])
}

let seq = 0

async function makeRinged(picture: CommentedPicture, find: (key: string) => Promise<string | null>): Promise<Made> {
  let timer: number | undefined
  let src: string | null = null
  const unmade = (): Made => (src === null ? 'missing' : null)
  const late = new Promise<Made>((resolve) => {
    timer = window.setTimeout(() => resolve(unmade()), RINGED_PICTURE_MS)
  })
  const made = (async () => {
    src = await find(picture.key)
    return src === null ? unmade() : readRingedPicture(src, picture, `ringed-${++seq}-${Date.now()}`)
  })().catch(unmade)
  const image = await Promise.race([made, late])
  window.clearTimeout(timer)
  return image
}
