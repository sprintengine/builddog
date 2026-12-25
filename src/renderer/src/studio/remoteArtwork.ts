import { useEffect, useState } from 'react'

import { STUDIO_EXTENSION_HOST_CAPABILITY } from '../../../../packages/studio-protocol/src/public'
import { windowHasStudio, windowStudioClient } from './windowStudioClient'

// A picture that a catalogue names at a web address, drawn without the window
// reaching the picture's host. The window asks its own BuildDog for it
// (`extension.artwork`), which reads it once and answers with its bytes, and
// the window draws those from a `data:` URL. That keeps every outside host out
// of the window's Content-Security-Policy, and it means that a plugin's logo
// or a source owner's avatar is read by the BuildDog, not by each window that
// shows it. A paired window and a web tab ask the same way.
//
// Every other picture (a `data:` or `blob:` URL, or a file the app ships) is
// drawn as it is.

/** Whether a picture's address is on the web, and so has to be read through the BuildDog. */
export function isRemoteArtwork(src: string): boolean {
  return /^https?:\/\//iu.test(src)
}

// Each picture that was read, as its `data:` URL. One that could not be read (a
// laptop that is offline) is asked for again the next time that it is drawn;
// the BuildDog paces how often its host is.
const settled = new Map<string, string>()
const pending = new Map<string, Promise<string | null>>()

/** A web picture as a `data:` URL read through this window's BuildDog, or null when it cannot be read. */
export function readRemoteArtwork(url: string): Promise<string | null> {
  const known = settled.get(url)
  if (known !== undefined) return Promise.resolve(known)
  const asked = pending.get(url)
  if (asked) return asked
  const answer = (async (): Promise<string | null> => {
    if (!windowHasStudio()) return null
    try {
      const client = await windowStudioClient()
      if (!client.supports(STUDIO_EXTENSION_HOST_CAPABILITY)) return null
      const read = await client.request('extension.artwork', { url })
      return read.ok ? `data:${read.mime};base64,${read.base64}` : null
    } catch {
      return null
    }
  })().then((result) => {
    if (result !== null) settled.set(url, result)
    pending.delete(url)
    return result
  })
  pending.set(url, answer)
  return answer
}

/**
 * The address to draw a picture from. A web address is read through the
 * BuildDog: it is `undefined` while that read is under way and null when the
 * picture cannot be read. Anything else is drawn as it is.
 */
export function useArtworkSrc(src: string | null | undefined): string | null | undefined {
  const remote = src && isRemoteArtwork(src) ? src : null
  const [read, setRead] = useState<{ url: string; result: string | null } | null>(null)
  useEffect(() => {
    if (!remote || settled.has(remote)) return
    let live = true
    void readRemoteArtwork(remote).then((result) => {
      if (live) setRead({ url: remote, result })
    })
    return () => {
      live = false
    }
  }, [remote])
  if (!src) return null
  if (!remote) return src
  const known = settled.get(remote)
  if (known !== undefined) return known
  return read?.url === remote ? read.result : undefined
}
