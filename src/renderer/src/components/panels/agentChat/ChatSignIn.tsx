import React, { useState } from 'react'

import type { StudioSignInDone, StudioSignInStarted } from '../../../../../../packages/studio-protocol/src/public'
import { copy as appCopy } from '../../../../../shared/copy'
import { Input, OutlineButton } from '../../ui'

// A chat whose agent is not signed in shows one button in place of the
// failure: "Sign in to Claude Code". It runs the agent's own sign-in on the
// machine that runs the chat, with no terminal, pointed at the config folder
// that the chat's agent uses (`providers.signInStart`). The page opens in the
// browser here. While the sign-in waits, the button gives way to the code to
// type on that page, or to a box for the code that the page gives back. Once
// the sign-in has finished, the message that failed is sent again.

/** The sign-in of one chat's agent, on the server that runs the chat. */
export type ChatSignInFlow = {
  /** What is signed in to: "Claude Code". */
  name: string
  start(): Promise<StudioSignInStarted>
  paste(id: string, code: string): Promise<boolean>
  wait(id: string): Promise<StudioSignInDone>
  cancel(id: string): Promise<void>
}

type Step =
  | { kind: 'idle' }
  | { kind: 'starting' }
  | { kind: 'waiting'; id: string; url: string; code: string | null; paste: boolean }
  | { kind: 'failed'; message: string }

function openPage(url: string): void {
  void window.api?.openExternal?.(url)
}

function failureText(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

export function ChatSignIn({ flow, onSignedIn }: { flow: ChatSignInFlow; onSignedIn: () => void }) {
  const [step, setStep] = useState<Step>({ kind: 'idle' })
  const [code, setCode] = useState('')
  const words = appCopy.panels.agentChat.timelineRows

  const signIn = async () => {
    setStep({ kind: 'starting' })
    try {
      const started = await flow.start()
      if (!started.ok) {
        setStep({ kind: 'failed', message: started.message })
        return
      }
      // Signed in already, as from another chat's button: nothing to open.
      if (!started.signedIn) {
        setStep({ kind: 'waiting', id: started.id, url: started.url, code: started.code, paste: started.paste })
        openPage(started.url)
      }
      const done = await flow.wait(started.id)
      if (!done.ok) {
        setStep({ kind: 'failed', message: done.message })
        return
      }
      setStep({ kind: 'idle' })
      onSignedIn()
    } catch (error) {
      setStep({ kind: 'failed', message: failureText(error) })
    }
  }

  const sendCode = (id: string) => {
    const typed = code.trim()
    if (!typed) return
    flow.paste(id, typed).then(
      (taken) => {
        if (!taken) {
          void flow.cancel(id).catch(() => undefined)
          setStep({ kind: 'failed', message: words.thatCodeWasNotTaken })
        }
      },
      (error: unknown) => setStep({ kind: 'failed', message: failureText(error) }),
    )
  }

  if (step.kind === 'waiting') {
    const open = (
      <OutlineButton size="sm" onClick={() => openPage(step.url)}>
        {words.openThePage}
      </OutlineButton>
    )
    return (
      <div className="mt-1 flex flex-wrap items-center gap-2">
        {step.paste ? (
          <Input
            size="sm"
            fullWidth={false}
            className="w-64"
            placeholder={words.pasteTheCodeFromThePage}
            aria-label={words.pasteTheCodeFromThePage}
            value={code}
            spellCheck={false}
            onChange={(event) => setCode(event.target.value)}
            onKeyDown={(event) => {
              if (event.key !== 'Enter') return
              event.preventDefault()
              event.stopPropagation()
              sendCode(step.id)
            }}
          />
        ) : step.code ? (
          <code className="select-all rounded-xs border border-[color:var(--border-subtle)] bg-[color:var(--bg-active)] px-2 py-0.5 font-mono text-body text-[color:var(--text-strong)]">
            {step.code}
          </code>
        ) : null}
        {open}
      </div>
    )
  }

  return (
    <div className="mt-1 flex flex-col items-start gap-1.5">
      {step.kind === 'failed' ? (
        <p className="text-body leading-[1.55] text-[color:var(--text-muted)]">{step.message}</p>
      ) : null}
      <OutlineButton size="sm" onClick={() => void signIn()} disabled={step.kind === 'starting'}>
        {words.signInTo(flow.name)}
      </OutlineButton>
    </div>
  )
}
