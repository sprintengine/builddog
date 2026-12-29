import type { JSX } from 'react'

import { copy } from '../../../../../shared/copy'
import { cliForConversationProvider } from '../../../../../shared/conversation-harness'
import type { AgentCli } from '../../../../../shared/workspace'
import { GhostButton } from '../../ui'
import { AnsweredQuestion } from './answeredQuestion'
import type { TranscriptEntry } from './conversationProjection'
import { SubagentIcon } from './subagentIcon'
import { useOpenSubagent } from './subagentViewStack'
import { CheckGlyph, CrossGlyph } from './toolRows/ToolKindGlyph'

const words = copy.panels.agentChat.subagentRequests

/**
 * Who asks, over a question in the chat that started them: the name opens the
 * sub-agent, where the rest of what it said is.
 */
export function SubagentAsker({
  subagentId,
  name,
  cli,
  machine,
}: {
  subagentId: string
  name: string
  cli: AgentCli | undefined
  /** Where it runs, for a project's thread on another machine than the project. */
  machine?: string
}): JSX.Element {
  const open = useOpenSubagent()
  return (
    <p
      data-subagent-asker={subagentId}
      className="flex min-w-0 items-center gap-1.5 text-meta text-[color:var(--text-muted)]"
    >
      <span className="shrink-0">{words.questionFrom}</span>
      <SubagentIcon cli={cli} />
      {open ? (
        <GhostButton
          size="inline"
          className="min-w-0"
          aria-label={words.openThread(name)}
          onClick={() => open({ kind: 'chat', agentId: subagentId })}
        >
          <span className="min-w-0 truncate">{name}</span>
        </GhostButton>
      ) : (
        <span className="min-w-0 truncate">{name}</span>
      )}
      {machine ? <span className="min-w-0 truncate">{words.onMachine(machine)}</span> : null}
    </p>
  )
}

/**
 * What a sub-agent asked, with what the person answered, where they answered it.
 * The sub-agent's own chat holds the same card; a person who works in the chat
 * that started it looks for the decision here.
 */
export function SubagentAnswerRow({
  entry,
}: {
  entry: Extract<TranscriptEntry, { kind: 'subagentAnswer' }>
}): JSX.Element {
  if (!entry.questions?.length)
    return (
      <div className="max-w-[68ch] border-l-2 border-[color:var(--border-default)] py-0.5 pl-4 pb-1">
        <div className="whitespace-pre-wrap text-meta leading-5 text-[color:var(--text-muted)] [overflow-wrap:anywhere]">
          {entry.summary}
        </div>
        <div className="mt-0.5 flex items-center gap-1.5 text-body font-medium text-[color:var(--text-strong)]">
          {entry.approved ? (
            <CheckGlyph className="icon-xs shrink-0 text-[color:var(--accent-primary)]" />
          ) : (
            <CrossGlyph className="icon-xs shrink-0 text-[color:var(--tone-error)]" />
          )}
          {entry.approved ? words.allowed(entry.name) : words.denied(entry.name)}
        </div>
      </div>
    )
  return (
    <div className="flex flex-col gap-2">
      <SubagentAsker
        subagentId={entry.subagentId}
        name={entry.name}
        cli={cliForConversationProvider(entry.providerId) ?? undefined}
      />
      {entry.questions.map((question, index) => {
        const answer = entry.approved ? entry.answers?.[question.question] : undefined
        return (
          <AnsweredQuestion
            key={question.question}
            id={`${entry.id}:${index}`}
            question={question}
            {...(answer ? { answer } : {})}
            {...(entry.approved ? {} : { outcome: words.dismissed })}
          />
        )
      })}
    </div>
  )
}
