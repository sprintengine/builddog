import React, { useEffect, useMemo, useState } from 'react'
import type { WorkspacePaneTab } from '../../../../../../shared/workspace'
import { MarkdownPreview, markdownPreviewParts } from '../../../panels/editor/MarkdownPreview'
import { basename } from '../../../../utils/paths'
import { CopyGlyphButton, InlineNotice, PanelHeader, LoadingOverlay, RetryButton } from '../../../ui'
import { filesApi } from '../../../../studio/files'
import { errorMessage } from '../../../../../../shared/errors'
import { copy } from '../../../../../../shared/copy'

// A markdown file read in the workspace pane: a plan an agent proposed, opened
// from its card in the conversation. Read-only, and rendered the way the
// editor previews markdown, so a plan reads as a document rather than as a
// card squeezed between tool rows.
//
// The file is read again whenever the tab comes to the front. An agent's own
// plan file moves on while it keeps planning, and the tab shows what is on
// disk now rather than what was there when it opened.

type DocumentRead = { path: string; content: string } | { path: string; error: string }

type DocumentTabProps = {
  tab: WorkspacePaneTab
  active: boolean
}

export function DocumentTab({ tab, active }: DocumentTabProps) {
  const path = tab.document?.path ?? ''
  const [read, setRead] = useState<DocumentRead | null>(null)
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    if (!active || !path) return
    let cancelled = false
    filesApi
      .readfile(path)
      .then((content) => {
        if (!cancelled) setRead({ path, content })
      })
      .catch((error: unknown) => {
        if (!cancelled) setRead({ path, error: errorMessage(error) })
      })
    return () => {
      cancelled = true
    }
  }, [active, path, attempt])

  const title = tab.title?.trim() || basename(path)
  const current = read?.path === path ? read : null
  const content = current && 'content' in current ? current.content : null
  const parts = useMemo(() => (content === null ? null : markdownPreviewParts(content)), [content])

  return (
    <div className="flex h-full min-h-0 flex-col bg-[color:var(--bg-surface)]">
      <PanelHeader
        title={title}
        // The whole path is long and cut at its end, which is the part that says something.
        subtitle={basename(path) === title ? undefined : basename(path)}
        primaryAction={
          content !== null ? (
            <CopyGlyphButton size="xs" label={copy.workspace.pane.document.documentTab.copyMarkdown} text={content} />
          ) : null
        }
      />
      {current === null ? (
        <LoadingOverlay label={copy.workspace.pane.document.documentTab.loadingDocument} />
      ) : 'error' in current ? (
        <div className="flex flex-1 items-center justify-center px-4">
          <InlineNotice
            tone="error"
            title={copy.workspace.pane.document.documentTab.couldnTOpenThisDocument}
            hint={<span className="break-all font-mono">{path}</span>}
            detail={current.error}
            className="w-full max-w-[46rem]"
            action={
              <RetryButton
                onClick={() => {
                  setRead(null)
                  setAttempt((count) => count + 1)
                }}
              />
            }
          />
        </div>
      ) : (
        <div
          data-ground="surface"
          className="markdown-file-preview min-h-0 flex-1 overflow-y-auto px-6 pb-8 pt-6 [scrollbar-gutter:stable]"
        >
          <div className="mx-auto max-w-4xl">
            {parts ? (
              <MarkdownPreview key={path} parts={parts} />
            ) : (
              <pre className="whitespace-pre-wrap break-words font-mono text-body leading-5 text-[color:var(--text-default)]">
                {current.content}
              </pre>
            )}
          </div>
        </div>
      )}
    </div>
  )
}
