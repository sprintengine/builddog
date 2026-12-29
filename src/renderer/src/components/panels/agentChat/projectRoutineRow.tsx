import type { JSX } from 'react'

import { copy } from '../../../../../shared/copy'
import { readResidentRoutineMessage } from '../../../../../shared/residents'
import { ScheduleGlyph } from '../../AppIcons'
import { RowButton } from '../../ui'
import { NoticeClock } from './agentNoticeRow'
import { ConversationMarkdown, useConversationLinkContext } from './conversationLinks'
import type { TranscriptEntry } from './conversationProjection'
import { useConversationDisclosure } from './conversationViewState'
import { ToolPanel } from './toolRows/ToolRow'
import { ChevronRightGlyph } from './toolRows/ToolKindGlyph'

// A routine of a project came due. The person did not write this, so it is no
// bubble of theirs: it is a step with the routine's name and when, and what the
// agent was asked to do is behind it.

type UserEntry = Extract<TranscriptEntry, { kind: 'user' }>

/** Only what BuildDog sent: a person may type the same words. */
export function projectRoutineOf(entry: UserEntry): { title: string; prompt: string } | null {
  return entry.origin?.reason === 'routine' ? readResidentRoutineMessage(entry.text) : null
}

export function ProjectRoutineRow({
  entry,
  routine,
}: {
  entry: UserEntry
  routine: { title: string; prompt: string }
}): JSX.Element {
  const context = useConversationLinkContext()
  const [open, setOpen] = useConversationDisclosure(context?.viewKey ?? '', `routine:${entry.id}`, false)
  return (
    <div className="pb-6" data-project-routine-message="">
      <div className="group/tool-row flex min-w-0 items-center gap-1 pr-1.5">
        <RowButton
          density="flush"
          className="min-w-0 max-w-fit shrink text-meta"
          aria-expanded={open}
          onClick={() => setOpen(!open)}
        >
          <ScheduleGlyph className="icon-sm shrink-0 text-[color:var(--text-subtle)]" />
          <span className="min-w-0 truncate text-[color:var(--text-subtle)] group-hover/tool-row:text-[color:var(--text-muted)]">
            {copy.projects.routines.ran(routine.title)}
          </span>
          <ChevronRightGlyph
            className={`icon-xs shrink-0 text-[color:var(--text-disabled)] motion-safe:transition-transform ${open ? 'rotate-90' : ''}`}
          />
        </RowButton>
        <span className="min-w-2 flex-1" />
        <NoticeClock at={entry.createdAt ?? 0} />
      </div>
      {open ? (
        <div className="ml-6 mt-1">
          <ToolPanel copyText={routine.prompt} mono={false}>
            <ConversationMarkdown text={routine.prompt} />
          </ToolPanel>
        </div>
      ) : null}
    </div>
  )
}
