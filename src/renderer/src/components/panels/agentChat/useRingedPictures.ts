import { useEffect, useMemo, useRef, useState } from 'react'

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

/** The composer's own pictures with the marked ones after them, as the message carries them. */
export function useRingedPictures(input: {
  draft: string
  /** Whether the chat's agent takes pictures. */
  enabled: boolean
  attachments: ConversationImageAttachment[]
  setAttachments: (update: (current: ConversationImageAttachment[]) => ConversationImageAttachment[]) => void
  /** Where the picture of a comment is, by its key; null when it is not to be found. */
  find: (key: string) => Promise<string | null>
  /** Counts one as on its way into the message, so that a send waits for it. */
  track: (work: Promise<void>) => Promise<void>
}): ConversationImageAttachment[] {
  const { draft, enabled, attachments, setAttachments, find, track } = input
  const pictures = useMemo(() => commentedPictures(draft), [draft])
  // What was made of each, by what it shows; null for one that could not be.
  const [made, setMade] = useState<ReadonlyMap<string, ConversationImageAttachment | null>>(() => new Map())
  const making = useRef(new Set<string>())
  const findRef = useRef(find)
  findRef.current = find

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
      ({ markKey, imageName }) =>
        !made.has(markKey) && !making.current.has(markKey) && !attachments.some(({ name }) => name === imageName),
    )
    for (const picture of wanted) {
      making.current.add(picture.markKey)
      void track(
        makeRinged(picture, findRef.current).then((image) => {
          making.current.delete(picture.markKey)
          setMade((current) => new Map(current).set(picture.markKey, image))
        }),
      )
    }
  }, [enabled, pictures, made, attachments, track])

  // One that no comment wants any more is let go of. One that could not be
  // made is tried again the next time that its comment is written.
  useEffect(() => {
    const wanted = new Set(pictures.map(({ markKey }) => markKey))
    setMade((current) =>
      [...current.keys()].every((key) => wanted.has(key))
        ? current
        : new Map([...current].filter(([key]) => wanted.has(key))),
    )
  }, [pictures])

  return useMemo(() => {
    const ringed = enabled ? pictures.flatMap(({ markKey }) => made.get(markKey) ?? []) : []
    const room = Math.max(0, MAX_ATTACHMENTS_PER_TURN - attachments.length)
    return ringed.length && room ? [...attachments, ...ringed.slice(0, room)] : attachments
  }, [enabled, pictures, made, attachments])
}

let seq = 0

async function makeRinged(
  picture: CommentedPicture,
  find: (key: string) => Promise<string | null>,
): Promise<ConversationImageAttachment | null> {
  let timer: number | undefined
  const late = new Promise<null>((resolve) => {
    timer = window.setTimeout(() => resolve(null), RINGED_PICTURE_MS)
  })
  const made = (async () => {
    const src = await find(picture.key)
    return src ? readRingedPicture(src, picture, `ringed-${++seq}-${Date.now()}`) : null
  })().catch(() => null)
  const image = await Promise.race([made, late])
  window.clearTimeout(timer)
  return image
}
