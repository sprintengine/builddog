// What a background agent came back with. The spawning call's own output is the
// agent's final report — the reason it was sent — so a settled lane shows its
// first line under the header, and opens onto the whole report. A lane that
// failed says so in words and in the error ink, never only by a glyph's colour.

import React, { useState } from 'react'
import type { ConversationJsonValue } from '../../../../../shared/conversation-runtime'
import { markdownClipboardHtml } from '../../../utils/markdownClipboardHtml'
import { GhostButton, InlineNotice, RowButton, Spinner } from '../../ui'
import type { TranscriptToolEntry } from './conversationProjection'
import { ConversationMarkdown, useConversationLinkContext } from './conversationLinks'
import { subagentResultPreview } from './subagentFacts'
import { useConversationDisclosure } from './conversationViewState'
import { useConversationTransport } from './conversationTransport'
import { ChevronRightGlyph } from './toolRows/ToolKindGlyph'
import { ToolPanel } from './toolRows/ToolRow'
import { errorMessage } from '../../../../../shared/errors'
import { copy } from '../../../../../shared/copy'

function text(value: ConversationJsonValue | undefined): string {
  return typeof value === 'string' ? value : value == null ? '' : JSON.stringify(value, null, 2)
}

export function SubagentLaneResult({ tool }: { tool: TranscriptToolEntry }) {
  const context = useConversationLinkContext()
  const transport = useConversationTransport()
  const [open, setOpen] = useConversationDisclosure(context?.viewKey ?? '', `lane-report:${tool.id}`, false)
  // The stored preview keeps a long report's beginning; the rest is fetched on
  // request, as a tool row fetches its full output.
  const [full, setFull] = useState<string>()
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string>()
  const failed = tool.outputStatus === 'error'
  const report = (full ?? tool.output ?? '').trim()
  const preview = subagentResultPreview(report)
  if (tool.status === 'running' || !preview) return null
  async function fetchFull() {
    if (!context?.agentId) return
    setLoading(true)
    setError(undefined)
    try {
      const result = await transport.toolDetail({
        workspaceRoot: context.workspaceRoot,
        workspaceId: context.workspaceId,
        agentId: context.agentId,
        toolUseId: tool.id,
      })
      if (result.ok) setFull(text(result.detail.output))
      else setError(result.message)
    } catch (failure) {
      setError(errorMessage(failure, copy.panels.agentChat.subagentResult.couldNotLoadTheFull))
    } finally {
      setLoading(false)
    }
  }
  const ink = failed
    ? 'text-[color:var(--tone-error)]'
    : 'text-[color:var(--text-subtle)] group-hover/tool-row:text-[color:var(--text-muted)]'
  return (
    <div className="ml-6 min-w-0">
      <div className="group/tool-row min-w-0 rounded-sm transition-colors hover:bg-[color:var(--bg-hover)]">
        <RowButton
          density="flush"
          className="min-w-0 gap-1 text-meta"
          aria-expanded={open}
          aria-label={`${failed ? copy.panels.agentChat.subagentResult.error : copy.panels.agentChat.subagentResult.report}: ${preview}`}
          onClick={() => setOpen(!open)}
        >
          {open ? (
            <span className={`min-w-0 ${ink}`}>
              {failed ? copy.panels.agentChat.subagentResult.error : copy.panels.agentChat.subagentResult.report}
            </span>
          ) : (
            <span className={`min-w-0 truncate ${ink}`}>{preview}</span>
          )}
          <ChevronRightGlyph
            className={`icon-xs ml-auto shrink-0 text-[color:var(--text-disabled)] transition-transform group-hover/tool-row:text-[color:var(--text-subtle)] ${open ? 'rotate-90' : ''}`}
          />
        </RowButton>
      </div>
      {open ? (
        <div className="mb-1.5 mt-1 flex flex-col items-start gap-1.5 text-meta [&>*]:w-full">
          <ToolPanel mono={false} copyText={report} copyHtml={() => markdownClipboardHtml(report)}>
            <ConversationMarkdown text={report} />
          </ToolPanel>
          {loading ? <Spinner label={copy.panels.agentChat.subagentResult.loadingTheFullReport} /> : null}
          {error ? (
            <InlineNotice
              tone="error"
              action={
                <GhostButton size="inline" onClick={() => void fetchFull()}>
                  {copy.panels.agentChat.subagentResult.retry}
                </GhostButton>
              }
            >
              {error}
            </InlineNotice>
          ) : null}
          {tool.truncated && full === undefined && !loading && !error && context?.agentId ? (
            <GhostButton size="inline" align="start" onClick={() => void fetchFull()}>
              {copy.panels.agentChat.subagentResult.showFullReport}
            </GhostButton>
          ) : null}
        </div>
      ) : null}
    </div>
  )
}
