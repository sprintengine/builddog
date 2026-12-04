import { memo, useId, useMemo } from 'react'
import type { TranscriptToolEntry } from '../conversationProjection'
import { knowledgeFilesRead } from '../knowledgeRuns'
import { ConversationFileLink, useConversationLinkContext } from '../conversationLinks'
import { useConversationDisclosure } from '../conversationViewState'
import { KnowledgeGlyph, RowButton } from '../../../ui'
import {
  knowledgeSearchQuestion,
  knowledgeSearchSources,
} from '../../../../../../../packages/conversation-protocol/src/knowledgeSteps'
import type { ConversationJsonValue } from '../../../../../../shared/conversation-runtime'
import { copy as appCopy } from '../../../../../../shared/copy'
import { ChevronRightGlyph } from './ToolKindGlyph'
import { stepWentWrong, ToolRow, toolGlyphInk, type ToolRowHeading } from './ToolRow'

// The steps that used the chat's knowledge base (owner ruling 2026-12-03),
// with the knowledge glyph in the knowledge base's purple: a run of reads is
// one row that opens to the files it read, and a search of its MCP server is
// its question, how many sources came back, and opens to them. No drawing of
// the notes' links: the files are the record (owner).

const words = appCopy.panels.agentChat.toolRows.knowledgeRow
const KNOWLEDGE_INK = 'text-[color:var(--sem-color-pill-knowledge)]'

/** A run of reads from the knowledge base, as one row that opens to the files. */
export const KnowledgeReadsRow = memo(function KnowledgeReadsRow({ tools }: { tools: TranscriptToolEntry[] }) {
  const context = useConversationLinkContext()
  const [open, setOpen] = useConversationDisclosure(context?.viewKey ?? '', `knowledge:${tools[0]?.id ?? ''}`, false)
  const listId = useId()
  const { files, running, failed } = useMemo(
    () => ({
      files: knowledgeFilesRead(tools),
      running: tools.some((tool) => tool.status === 'running'),
      failed: tools.filter(stepWentWrong).length,
    }),
    [tools],
  )
  if (!files.length) return null
  return (
    <div data-copy-exclude="" data-knowledge-reads="">
      <RowButton
        density="row"
        className="group/tool-row text-meta"
        aria-expanded={open}
        aria-controls={open ? listId : undefined}
        onClick={() => setOpen(!open)}
      >
        <span
          data-tone={failed ? 'error' : undefined}
          className={`flex shrink-0 ${running ? toolGlyphInk('running') : failed ? toolGlyphInk('error') : KNOWLEDGE_INK}`}
        >
          <KnowledgeGlyph className="icon-xs" />
        </span>
        <span
          className={`min-w-0 truncate ${running ? 'text-[color:var(--text-muted)]' : 'text-[color:var(--text-subtle)] group-hover/tool-row:text-[color:var(--text-muted)]'}`}
        >
          {running ? words.reading(files.length) : words.read(files.length)}
        </span>
        {running ? <span className="sr-only">{words.running}</span> : null}
        {failed ? <span className="shrink-0 text-[color:var(--tone-error)]">· {words.failed(failed)}</span> : null}
        <ChevronRightGlyph
          className={`icon-xs ml-auto shrink-0 text-[color:var(--text-disabled)] transition-transform group-hover/tool-row:text-[color:var(--text-subtle)] ${open ? 'rotate-90' : ''}`}
        />
      </RowButton>
      {open ? (
        <ul
          id={listId}
          className="mb-1.5 ml-6 flex flex-col gap-0.5 font-mono text-meta text-[color:var(--text-muted)]"
        >
          {files.map((file) => (
            <li key={file.path} className="min-w-0 truncate [&>button]:max-w-full [&>button]:truncate">
              <ConversationFileLink token={file.path} source="inlineCode" ink="quiet" label={file.name} />
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  )
})

/** The sources a search returned, one to a line. */
function KnowledgeSources({ sources }: { sources: string[] }) {
  return (
    <ul className="flex flex-col gap-0.5 font-mono text-meta text-[color:var(--text-muted)]">
      {sources.map((source) => (
        <li key={source} className="min-w-0 truncate [&>a]:truncate [&>button]:max-w-full [&>button]:truncate">
          <ConversationFileLink token={source} source="inlineCode" ink="quiet" />
        </li>
      ))}
    </ul>
  )
}

function sourcesOf(output: ConversationJsonValue | undefined): string[] {
  return knowledgeSearchSources(output)
}

/**
 * A search of the knowledge base's MCP server: the question it asked and how
 * many sources came back, opening to them. An answer that names no source
 * opens to the step's own output, as any other step does.
 */
export const KnowledgeSearchRow = memo(function KnowledgeSearchRow({ tool }: { tool: TranscriptToolEntry }) {
  const heading = useMemo<ToolRowHeading>(() => {
    const question = knowledgeSearchQuestion(tool.input)
    const running = tool.status === 'running'
    const sources = running ? [] : sourcesOf(tool.output)
    return {
      glyph: <KnowledgeGlyph className="icon-xs" />,
      ink: KNOWLEDGE_INK,
      title: running ? words.searching(question) : words.searched(question),
      ...(sources.length ? { aside: words.sources(sources.length) } : {}),
      body: (output) => {
        const found = sourcesOf(output)
        return found.length ? <KnowledgeSources sources={found} /> : null
      },
    }
  }, [tool])
  return <ToolRow tool={tool} heading={heading} />
})
