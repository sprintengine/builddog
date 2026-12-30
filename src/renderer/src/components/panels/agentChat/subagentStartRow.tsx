import { useState, type JSX } from 'react'
import { GhostButton, RowButton, TruncatedText } from '../../ui'
import type { AgentCli } from '../../../../../shared/workspace'
import { studioToolName } from './chatActivity'
import { ConversationMarkdown } from './conversationLinks'
import type { TranscriptToolEntry } from './conversationProjection'
import { harnessName, SubagentIcon, useLaneParentCli } from './subagentIcon'
import { useInProjectsOwnChat, useOpenSubagentsPanel } from './subagentStatus'
import { useOpenSubagent } from './subagentViewStack'
import { isSubagentStart } from './turnFolds'
import { ToolKindGlyph } from './toolRows/ToolKindGlyph'
import { asRecord } from '../../../../../shared/records'
import { copy } from '../../../../../shared/copy'

// `subagent.start` in the parent's transcript: one row that says who was
// started and opens it as a chat, in place of a tool call and its JSON.

/** The sub-agent that a `subagent.start` or `subagent.resume` call gave its task to, once it has answered. */
export function subagentTasked(tool: TranscriptToolEntry): string | null {
  const resumed = studioToolName(tool) === 'subagent_resume' || tool.name.endsWith('subagent.resume')
  return isSubagentStart(tool) || resumed ? answerOf(tool).subagentId : null
}

// The call's answer, when it came back whole: a long reply reaches the
// transcript cut, so the id is looked for in the text as well, and the reply
// is left to its own chat.
function answerOf(tool: TranscriptToolEntry): { subagentId: string | null; result: string | null } {
  const output = typeof tool.output === 'string' ? tool.output : ''
  try {
    const parsed = JSON.parse(output) as { subagentId?: unknown; result?: unknown }
    return {
      subagentId: typeof parsed.subagentId === 'string' ? parsed.subagentId : null,
      result: typeof parsed.result === 'string' ? parsed.result : null,
    }
  } catch {
    return { subagentId: /"subagentId":\s*"([^"]+)"/u.exec(output)?.[1] ?? null, result: null }
  }
}

/**
 * "Started a subagent · Cursor · muse-wonder-1.0 · Read-only". In the chat of a project's own agent it is a thread, by
 * its name: what it runs on is that agent's to choose.
 */
export function subagentStartWords(tool: TranscriptToolEntry, ofProject = false): string {
  const input = asRecord(tool.input) ?? {}
  if (ofProject) {
    const name = typeof input.name === 'string' ? input.name.trim() : ''
    return name ? copy.projects.thread.started(name) : copy.projects.thread.startedOne
  }
  const cli = typeof input.cli === 'string' ? harnessName(input.cli) : null
  const model = typeof input.cliModel === 'string' ? input.cliModel.replace(/\[.*$/u, '') : null
  return [
    copy.panels.agentChat.subagentStartRow.startedASubagent,
    cli,
    model,
    input.readOnly === true ? copy.panels.agentChat.subagentStartRow.readOnly : null,
  ]
    .filter(Boolean)
    .join(' · ')
}

export function SubagentStartRow({ tool }: { tool: TranscriptToolEntry }): JSX.Element {
  const open = useOpenSubagent()
  const openList = useOpenSubagentsPanel()
  const [replyOpen, setReplyOpen] = useState(false)
  const input = asRecord(tool.input) ?? {}
  const { subagentId, result } = answerOf(tool)
  // A call that names no CLI starts one on this chat's own.
  const chatCli = useLaneParentCli()
  const harness = typeof input.cli === 'string' ? (input.cli as AgentCli) : chatCli
  const words = subagentStartWords(tool, useInProjectsOwnChat())
  const line = (
    <span className="flex min-w-0 flex-1 items-center gap-2 text-meta text-[color:var(--text-muted)]">
      {harness ? <SubagentIcon cli={harness} /> : <ToolKindGlyph kind="subagent" />}
      <TruncatedText as="span" text={words} className="min-w-0" />
    </span>
  )
  // Until its call has answered, which one it started is not known, only where they are listed.
  const press = subagentId ? () => open?.({ kind: 'chat', agentId: subagentId }) : openList
  return (
    <div className="min-w-0">
      {press ? (
        <RowButton density="row" onClick={press} aria-label={copy.panels.agentChat.subagentStartRow.openIt(words)}>
          {line}
        </RowButton>
      ) : (
        <div className="flex px-2 py-1.5">{line}</div>
      )}
      {result ? (
        <>
          <GhostButton
            size="inline"
            tone="subtle"
            align="start"
            aria-expanded={replyOpen}
            onClick={() => setReplyOpen(!replyOpen)}
          >
            {replyOpen
              ? copy.panels.agentChat.subagentStartRow.hideItsReply
              : copy.panels.agentChat.subagentStartRow.showItsReply}
          </GhostButton>
          {replyOpen ? (
            <div className="min-w-0 px-2 pb-1 text-body">
              <ConversationMarkdown text={result} />
            </div>
          ) : null}
        </>
      ) : null}
    </div>
  )
}
