import React, { useId, useMemo, useState, type JSX } from 'react'

import type {
  ConversationMcpServerActionInput,
  ConversationMcpServerActionResult,
} from '../../../../../shared/conversation-runtime'
import { copy } from '../../../../../shared/copy'
import { errorMessage } from '../../../../../shared/errors'
import { Input, OutlineButton, Spinner } from '../../ui'
import { useConversationTransport } from './conversationTransport'
import { useShellReach } from './shellReach'

// Finishing an MCP server's sign-in for a chat on another machine. The chat's
// CLI waits for the sign-in's return on its own machine's loopback, so this
// computer's browser ends on a page that does not load. The person pastes that
// page's address here, and the machine that runs the chat checks it against the
// sign-in that it started and requests it there (`src/main/mcp-sign-in-return.ts`).

const words = copy.panels.agentChat.chatMcp

/** What an action answered, with the way to finish a sign-in whose return this computer's browser cannot reach. */
export type ChatMcpActionResult = ConversationMcpServerActionResult & {
  finish?: (callbackUrl: string) => Promise<ConversationMcpServerActionResult>
  /** What to say of a sign-in elsewhere that no pasted address can finish. */
  note?: string
}

/** The chat's hand on its MCP servers (`transport.mcpServerAction`), or undefined where it has none. */
export function useChatMcpAction():
  ((input: ConversationMcpServerActionInput) => Promise<ChatMcpActionResult>) | undefined {
  const act = useConversationTransport().mcpServerAction
  // The browser that opens is this computer's: on the chat's own machine its
  // return reaches the CLI by itself, and nothing is pasted.
  const { sameDisk } = useShellReach()
  return useMemo(
    () =>
      act
        ? async (input) => {
            const result = await act(input)
            if (!result.ok || !result.authUrl || sameDisk) return result
            if (!result.takesCallbackUrl) return { ...result, note: words.finishOnItsMachine }
            return { ...result, finish: (callbackUrl) => act({ ...input, callbackUrl }) }
          }
        : undefined,
    [act, sameDisk],
  )
}

/** Where the address that the browser ended on is pasted, until the machine takes it. */
export function McpSignInFinish({
  finish,
  onFinished,
}: {
  finish: NonNullable<ChatMcpActionResult['finish']>
  onFinished: () => void
}): JSX.Element {
  const hint = useId()
  const [address, setAddress] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const submit = async () => {
    const pasted = address.trim()
    if (!pasted || busy) return
    setBusy(true)
    setError(null)
    try {
      const result = await finish(pasted)
      if (result.ok) onFinished()
      else setError(result.message)
    } catch (caught) {
      setError(errorMessage(caught))
    } finally {
      setBusy(false)
    }
  }
  return (
    // Its keys and presses are its own: a picker row or a card around it takes neither.
    <form
      className="flex min-w-0 flex-col gap-1.5"
      onSubmit={(event) => {
        event.preventDefault()
        void submit()
      }}
      onClick={(event) => event.stopPropagation()}
      onPointerDown={(event) => event.stopPropagation()}
      onKeyDown={(event) => {
        if (event.key !== 'Escape') event.stopPropagation()
      }}
      onPaste={(event) => event.stopPropagation()}
      data-mcp-sign-in-finish=""
    >
      <p id={hint} className="text-meta text-[color:var(--text-muted)]">
        {words.pasteAddress}
      </p>
      <div className="flex items-center gap-1.5">
        <Input
          size="sm"
          className="min-w-0 flex-1"
          aria-label={words.addressLabel}
          aria-describedby={hint}
          autoComplete="off"
          spellCheck={false}
          value={address}
          disabled={busy}
          onChange={(event) => setAddress(event.target.value)}
        />
        <OutlineButton size="sm" type="submit" disabled={busy || !address.trim()}>
          {busy ? <Spinner size={12} label={words.finish} /> : words.finish}
        </OutlineButton>
      </div>
      {error ? (
        <p role="alert" className="text-meta text-[color:var(--tone-error)]">
          {error}
        </p>
      ) : null}
    </form>
  )
}
