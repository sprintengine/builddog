import React, { useState } from 'react'

import type { StudioSignInDone, StudioSignInStarted } from '../../../../../../packages/studio-protocol/src/public'
import { copy as appCopy } from '../../../../../shared/copy'
import { Input, LifecycleGlyph, LinkButton, OutlineButton, WorkingMark } from '../../ui'

// A chat whose agent is not signed in shows one button in place of the
// failure: "Sign in to Claude Code". It runs the agent's own sign-in on the
// machine that runs the chat, with no terminal, pointed at the config folder
// that the chat's agent uses (`providers.signInStart`). The page opens in the
// browser here. While the sign-in waits, the button says so, beside the code
// to type on that page where there is one. A box for a code that the page
// gives back is there for a sign-in finished on another device. Once the
// sign-in has finished, the message that failed is sent again.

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
  const [sending, setSending] = useState(false)
  const [pasting, setPasting] = useState(false)
  const words = appCopy.panels.agentChat.timelineRows

  const signIn = async () => {
    setStep({ kind: 'starting' })
    setCode('')
    setSending(false)
    setPasting(false)
    try {
      const started = await flow.start()
      if (!started.ok) {
        setStep({ kind: 'failed', message: started.message })
        return
      }
      setStep({ kind: 'waiting', id: started.id, url: started.url, code: started.code, paste: started.paste })
      openPage(started.url)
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

  // The code goes as soon as it is pasted, or by Enter or the button after it.
  // The box is held only while the code is handed over: a CLI that finds the
  // code incomplete asks for it again rather than ending, so the box has to
  // take another paste.
  const sendCode = (id: string, value: string = code) => {
    const typed = value.trim()
    if (!typed || sending) return
    setSending(true)
    flow
      .paste(id, typed)
      .then(
        (taken) => {
          if (taken) return
          void flow.cancel(id).catch(() => undefined)
          setStep({ kind: 'failed', message: words.thatCodeWasNotTaken })
        },
        (error: unknown) => setStep({ kind: 'failed', message: failureText(error) }),
      )
      .finally(() => setSending(false))
  }

  if (step.kind === 'waiting') {
    // The button stays where it was, held while the browser finishes the
    // sign-in. On this computer that is all: the page hands the sign-in back
    // by itself. A code is only for a sign-in finished on another device, so
    // its box waits behind a link. A sign-in by device code shows the code to
    // type on the page beside the button.
    return (
      <div className="mt-1 flex flex-col items-start gap-1.5">
        <div className="flex flex-wrap items-center gap-2">
          <OutlineButton size="sm" disabled>
            <span className="flex items-center gap-1.5">
              <WorkingMark label={words.waitingForTheBrowser} />
              {words.waitingForTheBrowser}
            </span>
          </OutlineButton>
          {step.code ? (
            <code className="select-all rounded-xs border border-[color:var(--border-subtle)] bg-[color:var(--bg-active)] px-2 py-0.5 font-mono text-body text-[color:var(--text-strong)]">
              {step.code}
            </code>
          ) : null}
          <LinkButton ink="quiet" onClick={() => openPage(step.url)}>
            {words.openTheSignInPageAgain}
          </LinkButton>
        </div>
        {step.paste && !pasting ? (
          <LinkButton ink="quiet" onClick={() => setPasting(true)}>
            {words.signedInOnAnotherDevice}
          </LinkButton>
        ) : null}
        {step.paste && pasting ? (
          <div className="flex flex-wrap items-center gap-2">
            <Input
              size="sm"
              fullWidth={false}
              className="w-64"
              autoFocus
              placeholder={words.pasteTheCodeFromThePage}
              aria-label={words.pasteTheCodeFromThePage}
              value={code}
              disabled={sending}
              spellCheck={false}
              onChange={(event) => setCode(event.target.value)}
              onPaste={(event) => {
                const pasted = event.clipboardData.getData('text').trim()
                if (!pasted) return
                event.preventDefault()
                setCode(pasted)
                sendCode(step.id, pasted)
              }}
              onKeyDown={(event) => {
                if (event.key !== 'Enter') return
                event.preventDefault()
                event.stopPropagation()
                sendCode(step.id)
              }}
            />
            <OutlineButton size="sm" onClick={() => sendCode(step.id)} disabled={sending || !code.trim()}>
              {words.signIn}
            </OutlineButton>
          </div>
        ) : null}
      </div>
    )
  }

  return (
    <div className="mt-1 flex flex-col items-start gap-1.5">
      {step.kind === 'failed' ? (
        <p className="flex items-start gap-2 text-body leading-[1.55] text-[color:var(--text-strong)]">
          <span className="mt-[0.2em] shrink-0">
            <LifecycleGlyph state="failed" label={words.signInDidNotFinish} />
          </span>
          {step.message}
        </p>
      ) : null}
      <OutlineButton size="sm" onClick={() => void signIn()} disabled={step.kind === 'starting'}>
        {words.signInTo(flow.name)}
      </OutlineButton>
    </div>
  )
}
