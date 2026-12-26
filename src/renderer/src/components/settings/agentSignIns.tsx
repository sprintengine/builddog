import { useEffect, useRef, useState } from 'react'

import { copy } from '../../../../shared/copy'
import { plainReason } from '../../utils/reportFailure'
import { cancelForgeSignIn, pasteSignInCode, startAgentSignIn, waitForForgeSignIn } from '../../studio/forgeSetup'
import { Input } from '../ui/Input'

// Signing in to an agent with no terminal: its own login runs in the server,
// and the screen shows the page to open and any code that goes between them.
// First-run setup's sign-in step and the row of an agent that was just
// installed in Settings ▸ Agents both use it.

const words = copy.setup.signIn
// What the log calls it; the page puts the reason after the same words.
const FAILED = words.signInFailed('').trim()

export type AgentSignIn =
  | { kind: 'starting' }
  | { kind: 'waiting'; id: string; url: string; code: string | null; paste: boolean; pasted?: boolean }
  | { kind: 'failed'; message: string }

/**
 * The sign-ins that one screen started. One still waiting when the person
 * leaves it is ended. `onDone` hears each one that worked.
 */
export function useAgentSignIns(onDone: (cli: string) => void) {
  const [flows, setFlows] = useState<Record<string, AgentSignIn>>({})
  const running = useRef(new Map<string, string>())
  const left = useRef(false)

  useEffect(() => {
    const held = running.current
    left.current = false
    return () => {
      left.current = true
      for (const id of held.values()) void cancelForgeSignIn(id).catch(() => undefined)
    }
  }, [])

  const put = (cli: string, flow: AgentSignIn | null) =>
    setFlows((all) => {
      const next = { ...all }
      if (flow) next[cli] = flow
      else delete next[cli]
      return next
    })

  const signIn = async (cli: string) => {
    put(cli, { kind: 'starting' })
    let id: string | null = null
    try {
      const started = await startAgentSignIn(cli)
      if (!started.ok) {
        put(cli, { kind: 'failed', message: plainReason(FAILED, started.message) })
        return
      }
      // The person moved on while it started, so nothing shows it any more.
      if (left.current) {
        void cancelForgeSignIn(started.id).catch(() => undefined)
        return
      }
      id = started.id
      running.current.set(cli, id)
      put(cli, { kind: 'waiting', id: started.id, url: started.url, code: started.code, paste: started.paste })
      void window.api?.openExternal?.(started.url)
      const done = await waitForForgeSignIn(started.id)
      // Cancelled from its row, which already offers Sign in again.
      if (running.current.get(cli) !== started.id) return
      running.current.delete(cli)
      if (!done.ok) {
        put(cli, { kind: 'failed', message: plainReason(FAILED, done.message) })
        return
      }
      put(cli, null)
      onDone(cli)
    } catch (error) {
      if (id && running.current.get(cli) !== id) return
      running.current.delete(cli)
      put(cli, { kind: 'failed', message: plainReason(FAILED, error) })
    }
  }

  const paste = async (cli: string, id: string, code: string) => {
    if (!code.trim()) return
    const showPasted = (pasted: boolean) =>
      setFlows((all) => {
        const flow = all[cli]
        return flow?.kind === 'waiting' && flow.id === id ? { ...all, [cli]: { ...flow, pasted } } : all
      })
    showPasted(true)
    try {
      // A sign-in that has just ended takes no code. Its own answer says how it ended.
      if (!(await pasteSignInCode(id, code.trim()))) showPasted(false)
    } catch (error) {
      // Another try starts a login of its own, so this one is ended rather than left waiting.
      cancel(cli)
      put(cli, { kind: 'failed', message: plainReason(FAILED, error) })
    }
  }

  /** Stop waiting for a sign-in, for a person who closed the page. */
  const cancel = (cli: string) => {
    const id = running.current.get(cli)
    running.current.delete(cli)
    put(cli, null)
    if (id) void cancelForgeSignIn(id).catch(() => undefined)
  }

  return { flows, signIn, paste, cancel }
}

/** The box for the code that the sign-in page gives back, sent with Return. */
export function PasteCode({ onCode }: { onCode: (code: string) => void }) {
  const [code, setCode] = useState('')
  return (
    <Input
      size="sm"
      fullWidth={false}
      aria-label={words.codeFromPage}
      value={code}
      spellCheck={false}
      onChange={(event) => setCode(event.target.value)}
      onKeyDown={(event) => {
        if (event.key === 'Enter') {
          event.preventDefault()
          event.stopPropagation()
          onCode(code)
        }
      }}
    />
  )
}
