// A question once it is settled, kept in the conversation where it was asked:
// what was asked, and what the person picked. A click shows every option that
// was offered, with the picked one marked.

import { readAnsweredQuestion } from '../../../../../../packages/conversation-timeline/src/answeredQuestion'
import type { ConversationQuestion } from '../../../../../shared/conversation-runtime'
import { copy } from '../../../../../shared/copy'
import { RowButton } from '../../ui'
import { useConversationLinkContext } from './conversationLinks'
import { useConversationDisclosure } from './conversationViewState'
import { parseOptionLabel } from './pendingDock'
import { InlineMarkdown } from './toolRows/InlineMarkdown'
import { CheckGlyph, ChevronRightGlyph } from './toolRows/ToolKindGlyph'

export function AnsweredQuestion({
  id,
  question,
  answer,
  outcome,
}: {
  /** Tells this question from every other in the chat, so that it stays as it was left. */
  id: string
  question: ConversationQuestion
  /** What went to the agent; absent for a question that got no answer. */
  answer?: string
  /** What became of a question that got no answer, in words. */
  outcome?: string
}): React.JSX.Element {
  const [open, setOpen] = useConversationDisclosure(
    useConversationLinkContext()?.viewKey ?? '',
    `question:${id}`,
    false,
  )
  const { picked, words } = answer ? readAnsweredQuestion(question, answer) : { picked: [], words: '' }
  const shown = open ? question.options : picked
  return (
    <div
      data-answered-question=""
      className="overflow-hidden rounded-lg border border-[color:var(--border-subtle)] bg-[color:var(--bg-surface)]"
    >
      <RowButton aria-expanded={open} disabled={question.options.length === 0} onClick={() => setOpen(!open)}>
        <span dir="auto" className="min-w-0 flex-1 text-body text-[color:var(--text-default)]">
          <InlineMarkdown text={question.question} />
        </span>
        <ChevronRightGlyph
          className={`icon-xs shrink-0 text-[color:var(--text-subtle)] transition-transform ${open ? 'rotate-90' : ''}`}
        />
      </RowButton>
      <ul className="flex flex-col gap-1.5 px-2 pb-2">
        {shown.map((option) => {
          const chosen = picked.includes(option)
          return (
            <li key={option.label} className="flex items-start gap-2">
              <span className="min-w-0 flex-1">
                <span
                  dir="auto"
                  className={`block text-body leading-5 ${
                    chosen ? 'font-medium text-[color:var(--text-strong)]' : 'text-[color:var(--text-muted)]'
                  }`}
                >
                  <InlineMarkdown text={parseOptionLabel(option.label).text} />
                </span>
                {open && option.description ? (
                  <span dir="auto" className="block text-meta text-[color:var(--text-muted)]">
                    <InlineMarkdown text={option.description} />
                  </span>
                ) : null}
              </span>
              {chosen ? <Picked /> : null}
            </li>
          )
        })}
        {words ? (
          <li className="flex items-start gap-2 text-body font-medium leading-5 text-[color:var(--text-strong)]">
            <span dir="auto" className="min-w-0 flex-1 whitespace-pre-wrap break-words">
              {words}
            </span>
            <Picked />
          </li>
        ) : null}
        {!answer && outcome ? <li className="text-meta text-[color:var(--text-subtle)]">{outcome}</li> : null}
      </ul>
    </div>
  )
}

function Picked(): React.JSX.Element {
  return (
    <CheckGlyph
      className="icon-xs mt-1 shrink-0 text-[color:var(--accent-primary)]"
      label={copy.panels.agentChat.timelineRows.yourAnswer}
    />
  )
}
