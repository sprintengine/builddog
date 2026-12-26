import React from 'react'

import { copy } from '../../../../shared/copy'
import type { WorkspaceDiagnosticsRollup } from '../../utils/diagnostics/aggregateDiagnostics'
import { formatBytes } from '../../utils/diagnostics/formatDiagnosticsReport'
import { chatsSummary } from '../../utils/diagnostics/tabSummaries'
import { formatRelativeMs, formatRelativeMsAgo } from '../../utils/relativeTime'
import { EmptyState } from '../ui'
import { Table } from '../ui/Table'
import { ROW_CLASS, Td, Th, Verdict, WarnMetric } from './diagnosticsParts'

const words = copy.diagnostics.diagnosticsContent

export type RunningChat = {
  id: string
  name: string
  /** Null where this computer cannot say. */
  memoryBytes: number | null
  openedAt: number | null
  /** What this window knows of the chat's terminals; null when it has none. */
  terminals: WorkspaceDiagnosticsRollup | null
}

/** The chats that run something now, with the memory each one takes. */
export function DiagnosticsChats({ chats, now }: { chats: RunningChat[]; now: number }) {
  if (chats.length === 0) return <EmptyState title={words.noChatsRunning} body={words.whenAChatShows} />
  const memory = chats.reduce((sum, chat) => sum + (chat.memoryBytes ?? 0), 0)
  // A column of zeros says nothing: the terminals' figures come with a terminal.
  const withTerminals = chats.some((chat) => chat.terminals !== null)
  return (
    <>
      <Verdict {...chatsSummary(chats.length, memory)} />
      <Table>
        <thead>
          <tr>
            <Th>{words.workspace}</Th>
            <Th numeric>{words.memory}</Th>
            <Th numeric>{words.liveFor}</Th>
            {withTerminals ? (
              <>
                <Th numeric>{words.terminals}</Th>
                <Th numeric>{words.active}</Th>
                <Th numeric>{words.hiddenVis}</Th>
                <Th numeric>{words.retained}</Th>
                <Th numeric>{words.lastOutput}</Th>
              </>
            ) : null}
          </tr>
        </thead>
        <tbody>
          {chats.map((chat) => (
            <tr key={chat.id} className={ROW_CLASS}>
              <Td title={chat.name}>
                <span className="block max-w-[22rem] truncate">{chat.name}</span>
              </Td>
              <Td numeric>{chat.memoryBytes === null ? '—' : formatBytes(chat.memoryBytes)}</Td>
              <Td numeric>
                {chat.openedAt === null ? '—' : formatRelativeMs(chat.openedAt, now) || words.underAMinute}
              </Td>
              {withTerminals ? <TerminalCells terminals={chat.terminals} now={now} /> : null}
            </tr>
          ))}
        </tbody>
      </Table>
    </>
  )
}

function TerminalCells({ terminals, now }: { terminals: WorkspaceDiagnosticsRollup | null; now: number }) {
  const hidden = terminals?.hiddenButVisibleCount ?? 0
  return (
    <>
      <Td numeric>{terminals?.liveTerminalCount ?? 0}</Td>
      <Td numeric>{terminals?.activeCount ?? 0}</Td>
      <Td numeric>
        <WarnMetric flagged={hidden > 0} label={words.terminalsVisibleWhileTheWorkspace}>
          {hidden}
        </WarnMetric>
      </Td>
      <Td numeric>{formatBytes(terminals?.totalRetainedReplayBytes ?? 0)}</Td>
      <Td numeric>{formatRelativeMsAgo(terminals?.lastOutputAt ?? null, now) || '—'}</Td>
    </>
  )
}
