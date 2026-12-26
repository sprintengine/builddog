// A row of a long-lived agent's chat, drawn as a text-message thread (residentThread.ts): its turn
// is its words in bubbles on the left, across from the person's on the right,
// with the cards that it showed the person where it showed them. The working
// line is its words alone, with no clock, thought or toggle beside it, and it
// changes to a line that says it has been at it a while once one step runs
// long. Every other row is drawn as any chat draws it.

import React, { useEffect, useMemo, useState } from 'react'

import { copy as appCopy } from '../../../../../shared/copy'
import { readResidentRoutineMessage } from '../../../../../shared/residents'
import { ScheduleGlyph } from '../../AppIcons'
import { useResidentChat } from '../../residents/residentChat'
import { CHAT_FIND_SEGMENT_ATTRIBUTE, chatFindSegmentKey } from './chatFindSegment'
import type { ConversationTimelineRow } from './conversationTimeline'
import { ConversationMarkdown } from './conversationLinks'
import { residentReplyParts, type ResidentWorkingRow } from './residentThread'
import { QUOTE_SOURCE_ATTRIBUTE } from './quoteAnchors'
import {
  MessageTimestamp,
  ResolvedDecisions,
  TimelineRow,
  TurnErrorBlock,
  WorkingTimelineRow,
  type TimelineChrome,
} from './timelineRows'
import { ToolRow } from './toolRows/ToolRow'
import { transcriptCardOf } from './transcriptCards'

type UserRow = Extract<ConversationTimelineRow, { kind: 'user' }>
type AssistantRow = Extract<ConversationTimelineRow, { kind: 'assistant' }>

// Its bubble: the person's bubble's shape, on the other side and in the pane's
// own colour, with the reply's markdown at its own size and no margin above
// the first block or below the last.
const BUBBLE =
  'max-w-[76%] min-w-0 rounded-sm border border-[color:var(--border-subtle)] bg-[color:var(--bg-surface)] px-3 py-1.5 ' +
  '[&_.markdown-rendered>:first-child]:mt-0 [&_.markdown-rendered>:last-child]:mb-0'

export const ResidentThreadRow = React.memo(function ResidentThreadRow({
  row,
  chrome,
}: {
  row: ConversationTimelineRow
  chrome: TimelineChrome
}) {
  const resident = useResidentChat()
  if (row.kind === 'user' && resident) {
    const routine = readResidentRoutineMessage(row.entry.text)
    if (routine) return <RoutineLine row={row} title={routine.title} />
  }
  if (row.kind === 'assistant')
    return (
      <div className="group/conversation" data-conversation-row-kind={row.kind}>
        <ResidentReply row={row} chrome={chrome} />
      </div>
    )
  if (row.kind === 'working') return <ResidentWorkingLine row={row} />
  return <TimelineRow row={row} chrome={chrome} />
})

// A routine woke the agent. The person did not write this, so it is not one of
// their bubbles: it is a line across the thread with the routine's name. What
// the routine asks for is in the agent's routines.
function RoutineLine({ row, title }: { row: UserRow; title: string }) {
  return (
    <div
      className="group/conversation flex items-center justify-center gap-2 pb-6"
      data-conversation-row-kind={row.kind}
      data-routine-message=""
    >
      <div className="resident-plate flex min-w-0 max-w-[76%] items-center gap-2 px-3 py-1 text-meta text-[color:var(--text-muted)]">
        <ScheduleGlyph className="icon-sm shrink-0" />
        <span className="sr-only">{appCopy.residents.routineRan}</span>
        <span className="truncate">{title}</span>
      </div>
    </div>
  )
}

function ResidentWorkingLine({ row }: { row: ResidentWorkingRow }) {
  const long = useReached(row.long?.at) ? row.long : undefined
  return (
    <div className="group/conversation" data-conversation-row-kind={row.kind} data-copy-exclude="">
      <WorkingTimelineRow row={{ kind: 'working', id: row.id, stage: row.stage, label: long?.label ?? row.label }} />
    </div>
  )
}

// Whether the clock has passed `at`, drawn again at the moment that it does.
function useReached(at: number | undefined): boolean {
  const [, setTick] = useState(0)
  const reached = at !== undefined && Date.now() >= at
  useEffect(() => {
    if (at === undefined || reached) return
    const timer = setTimeout(() => setTick((tick) => tick + 1), at - Date.now())
    return () => clearTimeout(timer)
  }, [at, reached])
  return reached
}

function ResidentReply({ row, chrome }: { row: AssistantRow; chrome: TimelineChrome }) {
  const { entry, tools, decisions } = row
  const parts = useMemo(() => residentReplyParts(entry, tools), [entry, tools])
  const quote = { [QUOTE_SOURCE_ATTRIBUTE]: entry.turnId }
  return (
    <div className="flex flex-col items-start gap-2 pb-6">
      {/* Screen readers skim a transcript by its headings, as a reply's own heading says. */}
      <h3 className="sr-only select-none">{chrome.assistantName}</h3>
      {parts.map((part) =>
        part.kind === 'text' ? (
          <div key={part.key} className={BUBBLE} {...quote}>
            <ConversationMarkdown text={part.text} />
          </div>
        ) : (
          <div key={part.tool.id} className="w-full min-w-0">
            <ResidentCard tool={part.tool} />
          </div>
        ),
      )}
      <ResolvedDecisions rows={decisions} className="w-full" />
      {/\S/u.test(entry.text) ? (
        <div
          className={BUBBLE}
          {...quote}
          {...{ [CHAT_FIND_SEGMENT_ATTRIBUTE]: chatFindSegmentKey.reply(entry.turnId) }}
        >
          <ConversationMarkdown text={entry.text} streaming={entry.status === 'streaming'} />
        </div>
      ) : null}
      {/* A reply that the connection cut off part way was not stopped by anyone. */}
      {entry.status === 'interrupted' || entry.cutOff ? (
        <span data-copy-exclude="" className="text-micro text-[color:var(--text-subtle)]">
          {entry.status === 'interrupted'
            ? appCopy.panels.agentChat.timelineRows.stopped
            : appCopy.panels.agentChat.timelineRows.cutOff}
        </span>
      ) : null}
      {entry.status !== 'streaming' ? (
        <div data-copy-exclude="" className="flex">
          <MessageTimestamp at={entry.completedAt ?? entry.startedAt} />
        </div>
      ) : null}
      {entry.status === 'failed' ? (
        <div className="w-full min-w-0">
          <TurnErrorBlock entry={entry} chrome={chrome} />
        </div>
      ) : null}
    </div>
  )
}

// A card that it showed the person, drawn as every chat draws it, with its
// step's own row where the card has nothing to show, so the call is not lost.
function ResidentCard({ tool }: { tool: AssistantRow['tools'][number] }) {
  const Card = transcriptCardOf(tool)
  return Card ? <Card tool={tool} fallback={<ToolRow tool={tool} />} /> : null
}
