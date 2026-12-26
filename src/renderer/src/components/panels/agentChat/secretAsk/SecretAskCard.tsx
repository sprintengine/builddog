import React, { memo, useEffect, useId, useState } from 'react'

import type { StudioSecretAsk } from '../../../../../../../packages/studio-protocol/src/public'
import type { ConversationKey } from '../../../../../../shared/conversation-runtime'
import { copy } from '../../../../../../shared/copy'
import { GhostButton, PrimaryButton } from '../../../ui/Buttons'
import { Field } from '../../../ui/Field'
import { Input } from '../../../ui/Input'
import { LinkButton } from '../../../ui/LinkButton'
import { SECRET_INPUT_PROPS, secretSiteHosts } from '../../../ui/secretInputProps'
import { useConversationLinkContext } from '../conversationLinks'
import { useResidentChat } from '../../../residents/residentChat'
import type { TranscriptToolEntry } from '../conversationProjection'
import { useConversationTransport, type ConversationTransport } from '../conversationTransport'
import { secretAskCall } from '../turnFolds'
import { isImeKey } from '../../../../utils/imeKey'

// A password, a key or another secret that the chat's agent asks the person
// for (Studio's `secret.ask`), drawn where the call is. The ask and its answer
// are kept on the Studio that the chat lives on, so every window, a paired
// machine and a browser tab show the same one.
//
// What is typed is this component's own state: it is in no draft, no store and
// no message, it goes up by a method of its own (`saveSecret`), and the box is
// gone once it is saved. The line that says where it goes is BuildDog's, read
// from how the Studio will use the value and never from the agent's words.

const t = copy.panels.agentChat.secretAsk

type Followed = { canAnswer: boolean; asks: readonly StudioSecretAsk[] | null; ended: boolean }

export const SecretAskCard = memo(function SecretAskCard({
  tool,
  fallback,
}: {
  tool: TranscriptToolEntry
  /** Drawn instead where there is no ask to show: a Studio that keeps none, or an ask that is no longer kept. */
  fallback: React.ReactNode
}): React.ReactNode {
  const name = secretAskCall(tool)
  const link = useConversationLinkContext()
  const transport = useConversationTransport()
  const resident = useResidentChat()
  const [followed, setFollowed] = useState<Followed>({ canAnswer: false, asks: null, ended: false })
  const workspaceId = link?.workspaceId
  const agentId = link?.agentId
  const workspaceRoot = link?.workspaceRoot
  useEffect(() => {
    if (!workspaceId || !agentId || !transport.followSecretAsks) {
      setFollowed({ canAnswer: false, asks: null, ended: true })
      return undefined
    }
    return transport.followSecretAsks(
      { key: { workspaceId, agentId, workspaceRoot } as ConversationKey },
      {
        onAccess: (canAnswer) => setFollowed((now) => ({ ...now, canAnswer })),
        onAsks: (asks) => setFollowed((now) => ({ ...now, asks, ended: false })),
        onEnd: () => setFollowed((now) => ({ ...now, asks: null, ended: true })),
      },
    )
  }, [transport, workspaceId, agentId, workspaceRoot])

  if (!workspaceId || !agentId || followed.ended) return fallback
  const ask = followed.asks?.find((each) => each.name === name)
  if (!ask)
    // While the call runs, the Studio may not have the ask yet.
    return followed.asks && tool.status === 'done' ? fallback : <div className="mb-3 min-h-8" aria-busy="true" />
  // Its desktop keeps such a key and asks for it itself (residents/ResidentAsks.tsx), so nothing in the
  // container has a reason to ask, and what was typed here would go into it.
  if (ask.use.kind === 'site' && resident?.keepsKeys) return fallback
  const chatKey = { workspaceId, agentId, workspaceRoot } as ConversationKey
  return (
    <SecretAskBody
      ask={ask}
      line={ask.use.kind === 'site' ? t.forSites(secretSiteHosts(ask.use.sites)) : t.asFile}
      canAnswer={followed.canAnswer && transport.capabilities.operate && transport.saveSecret !== undefined}
      onSave={(values) => transport.saveSecret!({ key: chatKey, name: ask.name, values })}
      onDismiss={() => transport.dismissSecret!({ key: chatKey, name: ask.name })}
    />
  )
})

function settledLine(ask: StudioSecretAsk): string {
  if (ask.state === 'gone') return t.gone(ask.title)
  if (ask.state === 'declined') return ask.by ? t.declinedOn(ask.by, ask.title) : t.declined(ask.title)
  return ask.by ? t.savedOn(ask.by, ask.title) : t.saved(ask.title)
}

type Answer = ReturnType<NonNullable<ConversationTransport['saveSecret']>>

/**
 * One ask: the card while it waits, and a line once it is answered. An ask
 * with no field to fill is a question for a yes, and `answers` names its buttons.
 */
export function SecretAskBody({
  ask,
  line,
  answers = { save: t.save, decline: t.decline },
  canAnswer,
  onSave,
  onDismiss,
}: {
  ask: StudioSecretAsk
  /** Where the value is kept and where it goes, in BuildDog's words. */
  line: string
  answers?: { save: string; decline: string }
  canAnswer: boolean
  onSave: (values: Record<string, string>) => Answer
  onDismiss: () => Answer
}): React.ReactNode {
  const id = useId()
  const [typed, setTyped] = useState<Record<string, string>>({})
  const [sending, setSending] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  const waiting = ask.state === 'waiting'
  // Answered here or on another device: nothing that was typed stays behind.
  useEffect(() => {
    if (!waiting) setTyped({})
  }, [waiting])

  const answer = async (work: () => Answer): Promise<void> => {
    if (sending) return
    setSending(true)
    setProblem(null)
    const answered = await work()
    setSending(false)
    if (!answered.ok) setProblem(answered.message)
  }
  const dismiss = () => void answer(onDismiss)
  const alert = problem ? (
    <p role="alert" className="text-meta text-[color:var(--tone-error)]">
      {problem}
    </p>
  ) : null

  if (!waiting)
    return (
      <div data-copy-exclude="" className="mb-3 flex flex-col gap-1 text-meta text-[color:var(--text-muted)]">
        <p>
          {settledLine(ask)}
          {ask.state === 'saved' && canAnswer ? (
            <>
              {' '}
              <LinkButton ink="quiet" disabled={sending} onClick={dismiss}>
                {t.forget}
              </LinkButton>
            </>
          ) : null}
        </p>
        {alert}
      </div>
    )

  const ready = ask.fields.every((field) => field.optional || (typed[field.name] ?? '').trim() !== '')
  const save = () => {
    if (ready) void answer(() => onSave(typed))
  }
  const only = ask.fields.length === 1
  // Named by its host, so the agent's words cannot say that it leads somewhere else.
  const page = ask.url?.startsWith('https://') && URL.canParse(ask.url) ? new URL(ask.url) : null
  const box = (field: StudioSecretAsk['fields'][number]) => (
    <Input
      {...SECRET_INPUT_PROPS}
      type={field.hidden ? 'password' : 'text'}
      aria-label={only ? ask.title : undefined}
      aria-describedby={`${id}-line`}
      value={typed[field.name] ?? ''}
      readOnly={sending}
      onChange={(event) => {
        const value = event.currentTarget.value
        setTyped((now) => ({ ...now, [field.name]: value }))
        setProblem(null)
      }}
      onKeyDown={(event) => {
        if (event.key !== 'Enter' || isImeKey(event)) return
        event.preventDefault()
        save()
      }}
    />
  )
  return (
    <div
      data-copy-exclude=""
      data-secret-ask=""
      role="group"
      aria-labelledby={`${id}-title`}
      className={
        'mb-3 flex w-full flex-col gap-[var(--sem-space-md)] rounded-lg border border-[color:var(--border-default)] ' +
        'bg-[color:var(--bg-surface-raised)] p-[var(--sem-space-md)] text-body text-[color:var(--text-default)]'
      }
    >
      <div className="flex flex-col gap-1">
        <p id={`${id}-title`} className="font-medium text-[color:var(--text-strong)]">
          {ask.title}
        </p>
        <p>{ask.reason}</p>
        {page ? (
          <LinkButton
            className="self-start"
            onClick={() => void window.open(page.href, '_blank', 'noopener,noreferrer')}
          >
            {page.host}
          </LinkButton>
        ) : null}
      </div>
      {canAnswer
        ? ask.fields.map((field) =>
            only ? (
              <React.Fragment key={field.name}>{box(field)}</React.Fragment>
            ) : (
              <Field
                key={field.name}
                htmlFor={`${id}-${field.name}`}
                label={field.optional ? t.optional(field.label) : field.label}
              >
                {box(field)}
              </Field>
            ),
          )
        : null}
      <p id={`${id}-line`} className="text-meta text-[color:var(--text-muted)]">
        {line}
      </p>
      {alert}
      {canAnswer ? (
        <div className="flex items-center gap-2">
          <PrimaryButton size="sm" disabled={!ready || sending} onClick={save}>
            {answers.save}
          </PrimaryButton>
          <GhostButton size="sm" disabled={sending} onClick={dismiss}>
            {answers.decline}
          </GhostButton>
        </div>
      ) : (
        <p className="text-meta text-[color:var(--text-muted)]">{t.waiting}</p>
      )}
    </div>
  )
}
