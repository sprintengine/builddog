import { useEffect, useRef, useState } from 'react'
import { StudioError } from '../../../../../../packages/client-runtime/src/public'
import type { ChatMedia } from '../../../../../shared/links/imageSource'
import { copy } from '../../../../../shared/copy'
import { OutlineButton, Spinner } from '../../ui'
import { PlayGlyph } from '../../ui/TourGlyphs'
import { useConversationTransport } from './conversationTransport'
import { useChatFile } from './useLocalImage'

function objectUrl(dataUrl: string): string {
  const [, type = '', data = ''] = /^data:([^;,]+);base64,(.*)$/su.exec(dataUrl) ?? []
  return URL.createObjectURL(new Blob([Uint8Array.from(atob(data), (char) => char.charCodeAt(0))], { type }))
}

/**
 * A video or a sound that a reply names, by its file's name until the person
 * plays it. Nothing is read before that: a file is up to 20 MB, and may have
 * to cross from another machine. The machine that runs the chat hands it over
 * as it does a picture, and refuses it in the same places.
 */
export function ConversationMedia({ media, alt }: { media: ChatMedia; alt: string }) {
  const { files } = useConversationTransport().services
  const resolved = useChatFile(media.path, { home: true })
  const name = alt || (media.path.split(/[\\/]/u).at(-1) ?? media.path)
  const words = copy.panels.agentChat.conversationMedia
  const [state, setState] = useState<'idle' | 'loading' | { url: string } | { problem: string }>('idle')
  const mounted = useRef(true)
  const url = typeof state === 'object' && 'url' in state ? state.url : null
  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
    }
  }, [])
  useEffect(() => (url ? () => URL.revokeObjectURL(url) : undefined), [url])

  if (typeof state === 'object' && 'problem' in state)
    return <span className="text-[color:var(--text-muted)]">{state.problem}</span>
  if (!resolved) return <span className="text-[color:var(--text-muted)]">{name}</span>
  if (url) {
    // The person asked for it, so it starts once it is here.
    const player = {
      src: url,
      controls: true,
      autoPlay: true,
      'aria-label': name,
      onError: () => setState({ problem: words.cannotPlay(name) }),
    }
    return media.kind === 'video' ? (
      <video {...player} playsInline className="my-2 block max-h-80 max-w-full rounded-sm" />
    ) : (
      <audio {...player} className="my-2 block w-full max-w-md in-data-[mode=dark]:scheme-dark" />
    )
  }
  const play = async () => {
    setState('loading')
    const next = await files.readImage(resolved, 'play').then(
      (dataUrl) => () => ({ url: objectUrl(dataUrl) }),
      (error: unknown) => () => ({
        // How large it is, and how large it may be, is the machine's to say.
        problem: error instanceof StudioError && error.code === 'too_large' ? error.message : words.noLongerThere(name),
      }),
    )
    if (mounted.current) setState(next())
  }
  return (
    <OutlineButton
      aria-label={words.play(name)}
      busy={state === 'loading'}
      disabled={state === 'loading'}
      onClick={() => void play()}
      className="my-2 max-w-full"
    >
      {state === 'loading' ? <Spinner /> : <PlayGlyph className="icon-sm shrink-0" />}
      <span className="min-w-0 truncate">{name}</span>
    </OutlineButton>
  )
}
