import React, { useEffect, useMemo, useRef, useState } from 'react'
import type { editor as MonacoEditorInstance } from 'monaco-editor'
import MonacoEditor from '../editor/MonacoEditor'
import {
  combineConflictSides,
  conflictSideLabels,
  hasGitConflictMarkers,
  lineEndingOf,
  parseGitConflictBlocks,
  replaceGitConflictBlock,
} from '../../utils/gitConflictMarkers'
import { getGitEntry, useGitStatus, useGitTreeRevision } from '../../hooks/useGitStatus'
import { remeasureMonacoFontsOnLoad, useCodeFontFamily } from '../../utils/fonts'
import { useMonacoBaseTheme } from '../../hooks/useAppTheme'
import { detectLanguage } from '../../utils/files'
import { configureMonacoLanguages } from '../../utils/patchLanguage'
import {
  EmptyState,
  GhostButton,
  InlineNotice,
  PanelHeader,
  PrimaryButton,
  Section,
  LifecycleGlyph,
  LinkButton,
  OutlineButton,
  LoadingOverlay,
  RetryButton,
} from '../ui'
import { Disclosure } from '../ui/Disclosure'
import { useConfirmDialog } from '../ui/ConfirmDialog'
import { basename } from '../../utils/paths'
import { plainError, type PlainError } from '../../utils/plainError'
import { reportDone } from '../../utils/reportFailure'
import { gitApi } from '../../studio/git'
import { useSizeAttributes, type SizeAttributes } from '../../hooks/useSizeAttributes'
import { copy } from '../../../../shared/copy'
import { errorMessage } from '../../../../shared/errors'

type ResolverState =
  | { status: 'loading' }
  | { status: 'error'; message: string }
  | {
      status: 'ready'
      conflict: GitConflictFileContent
      content: string
      /** The file's text as it was last read or saved here: what a save may write over. */
      onDisk: string
      saving: boolean
      /** The content that was saved and marked resolved. Typing on takes the "resolved" away. */
      saved: string | null
      failure: Failure | null
    }

/** `news`: git stopped where it is expected to, which is no error. `reload`: the file has to be read again first. */
type Failure = { title: string; error: PlainError; kind?: 'news' | 'reload' }

type Props = {
  repoRoot: string
  filePath: string
  /** The conflict is over: the file is no longer conflicted and nothing is in progress. */
  onFinished?: () => void
  /** Goes on to another file that is still in conflict, and leaves this one. */
  onNext?: (filePath: string, relativePath: string) => void
}

const words = copy.panels.gitConflictResolverPanel

/** The file as it was just read. */
const freshState = (
  conflict: GitConflictFileContent,
  failure: Failure | null,
  saved: string | null = null,
): ResolverState => ({
  status: 'ready',
  conflict,
  content: conflict.result,
  onDisk: conflict.result,
  saving: false,
  saved,
  failure,
})
const NEW_CONFLICTS: Failure = {
  title: words.newConflictsInThisFile,
  error: { text: words.lastAnswerIsSaved },
  kind: 'news',
}
/** Whether the index holds a side of it. Marking a file resolved takes them all away. */
const isConflicted = (file: GitConflictFileContent) => (file.base ?? file.ours ?? file.theirs) !== null

const RESOLVER_SIZES: SizeAttributes = { 'data-wide': ({ width }) => width >= 640 }

export default function GitConflictResolverPanel({ repoRoot, filePath, onFinished, onNext }: Props) {
  const [state, setState] = useState<ResolverState>({ status: 'loading' })
  // Counts the presses of Try again.
  const [attempt, setAttempt] = useState(0)
  const sizeRef = useSizeAttributes<HTMLDivElement>(RESOLVER_SIZES)
  const language = detectLanguage(filePath)
  const monacoTheme = useMonacoBaseTheme()
  const codeFontFamily = useCodeFontFamily()
  const dialog = useConfirmDialog()
  const blocks = useMemo(() => (state.status === 'ready' ? parseGitConflictBlocks(state.content) : []), [state])
  const git = useGitStatus(repoRoot)
  const operation = git.status?.operation ?? null
  const labels = conflictSideLabels(operation)
  const [finishing, setFinishing] = useState(false)
  // The conflict cards beside the editor show where each one is in it.
  const [editor, setEditor] = useState<MonacoEditorInstance.IStandaloneCodeEditor | null>(null)
  const blockLines = useMemo(
    () =>
      state.status === 'ready'
        ? blocks.map((block) => ({
            from: lineAt(state.content, block.startOffset),
            to: lineAt(state.content, block.endOffset),
          }))
        : [],
    [blocks, state],
  )
  useEffect(() => {
    const marks = editor?.createDecorationsCollection(
      blockLines.map(({ from, to }) => ({
        range: { startLineNumber: from, startColumn: 1, endLineNumber: to, endColumn: 1 },
        options: { isWholeLine: true, className: 'git-conflict-block' },
      })),
    )
    return () => marks?.clear()
  }, [editor, blockLines])
  // Once git says the file is no longer conflicted and the merge (or rebase,
  // or pick) is over, the tab has nothing left to resolve: it closes, rather
  // than staying behind on the content it loaded.
  const relativePath = state.status === 'ready' ? state.conflict.relativePath : null
  const conflictPath = state.status === 'ready' ? state.conflict.path : null
  const stillConflicted = getGitEntry(git.status, conflictPath)?.status === 'conflicted'
  const waiting = Object.values(git.status?.files ?? {})
    .filter((entry) => entry.status === 'conflicted' && entry.relativePath !== relativePath)
    .sort((a, b) => a.relativePath.localeCompare(b.relativePath))
  const next = waiting[0]
  const finished =
    git.repoState === 'ready' && git.status !== null && conflictPath !== null && !stillConflicted && operation === null
  // A stash put back has no merge to finish, so other files may still wait.
  const over = finished && waiting.length === 0
  const savedHere = state.status === 'ready' && state.saved !== null
  const finishedHere = useRef(false)
  useEffect(() => {
    if (!over || finishedHere.current) return
    finishedHere.current = true
    if (savedHere) reportDone(words.allResolved)
    onFinished?.()
  }, [over, savedHere, onFinished])

  useEffect(() => {
    let cancelled = false
    setState({ status: 'loading' })

    const load = async () => {
      const conflict = await gitApi.getGitConflictFile(repoRoot, filePath)
      if (cancelled) return
      if (!conflict) {
        setState({ status: 'error', message: words.thisFileIsNotAvailable })
        return
      }

      setState(freshState(conflict, null))
    }

    void load().catch((error) => {
      if (cancelled) return
      setState({ status: 'error', message: errorMessage(error) })
    })

    return () => {
      cancelled = true
    }
  }, [filePath, repoRoot, attempt])

  // The merge or rebase can go on elsewhere, from the Git pane or a terminal,
  // and stop on this file once more. What was saved here is then the answer to
  // the conflict before, so the new one takes its place. Each read of the tree
  // is a chance to notice: the list of files can come back the same.
  const revision = useGitTreeRevision(git.repoRoot)
  const answered = state.status === 'ready' && state.saved === state.content ? state.saved : null
  useEffect(() => {
    if (answered === null || !stillConflicted || finishing) return
    let cancelled = false
    void gitApi
      .getGitConflictFile(repoRoot, filePath)
      .then((conflict) => {
        if (cancelled || !conflict || !isConflicted(conflict)) return
        setState(freshState(conflict, NEW_CONFLICTS))
      })
      // The next read tries again, and a save over a changed file is refused.
      .catch(() => {})
    return () => {
      cancelled = true
    }
  }, [answered, stillConflicted, finishing, revision, repoRoot, filePath])

  const updateContent = (content: string) => {
    setState((current) => (current.status === 'ready' ? { ...current, content } : current))
  }

  const applyBlock = (blockIndex: number, replacement: string) => {
    setState((current) => {
      if (current.status !== 'ready') return current
      const nextBlock = parseGitConflictBlocks(current.content)[blockIndex]
      if (!nextBlock) return current
      return {
        ...current,
        content: replaceGitConflictBlock(current.content, nextBlock, replacement),
        failure: null,
      }
    })
  }

  const saveResolved = async () => {
    if (state.status !== 'ready' || state.saving) return
    if (hasGitConflictMarkers(state.content)) {
      const confirmed = await dialog.confirm({
        title: words.conflictMarkersRemain,
        body: words.theFileStillHasConflict,
        confirmLabel: words.markResolved,
        tone: 'danger',
      })
      if (!confirmed) return
    }

    const { content, onDisk } = state
    setState({ ...state, saving: true, saved: null, failure: null })
    const settle = (change: { saved: string; onDisk: string } | { failure: Failure; onDisk?: string }) =>
      setState((current) => (current.status === 'ready' ? { ...current, saving: false, ...change } : current))
    const title = words.unableToMarkResolved
    try {
      const result = await gitApi.resolveGitConflict(repoRoot, filePath, content, onDisk)
      if (result.ok) return settle({ saved: content, onDisk: content })
      const error = plainError(result.message)
      if (result.failureStep === 'reload') return settle({ failure: { title, error, kind: 'reload' } })
      // The text was written, and git then refused to mark it.
      settle({ failure: { title, error }, onDisk: content })
    } catch (error) {
      settle({ failure: { title, error: plainError(error) } })
    }
  }

  /**
   * The operation did not end. A rebase goes on through its commits, so the
   * file on disk may be the next one's by now, in conflict or not: it is read
   * again before anything can be saved over it.
   */
  const stopped = async (during: GitRepoOperation, result: GitCommandResult) => {
    const conflict = await gitApi.getGitConflictFile(repoRoot, filePath)
    await git.refresh()
    if (!conflict) throw new Error(words.thisFileIsNotAvailable)
    if (result.stoppedOnConflicts && isConflicted(conflict)) return setState(freshState(conflict, NEW_CONFLICTS))
    const failure: Failure = result.stoppedOnConflicts
      ? { title: words.stoppedAgain(during), error: plainError(result.message), kind: 'news' }
      : { title: words.couldNotFinish(during), error: plainError(result.message) }
    setState(freshState(conflict, failure, isConflicted(conflict) ? null : conflict.result))
  }

  const finish = async () => {
    if (!operation || finishing) return
    setFinishing(true)
    try {
      const result = await gitApi.continueGitOperation(repoRoot, operation)
      if (!result.ok) return await stopped(operation, result)
      finishedHere.current = true
      reportDone(words.finished(operation))
      onFinished?.()
    } catch (error) {
      const failure = { title: words.couldNotFinish(operation), error: plainError(error) }
      setState((current) => (current.status === 'ready' ? { ...current, failure } : current))
    } finally {
      setFinishing(false)
    }
  }

  if (state.status === 'loading') {
    return <LoadingOverlay label={words.loadingConflict} className="bg-[color:var(--bg-app)]" />
  }

  if (state.status === 'error') {
    return (
      <div className="flex h-full items-center justify-center bg-[color:var(--bg-app)] px-6">
        <InlineNotice
          tone="error"
          title={words.couldNotLoadTheConflict}
          detail={state.message}
          action={
            <RetryButton
              onClick={() => {
                setState({ status: 'loading' })
                setAttempt((count) => count + 1)
              }}
            />
          }
        />
      </div>
    )
  }

  const resolved = state.saved !== null && state.saved === state.content

  return (
    <div className="flex h-full flex-col overflow-hidden bg-[color:var(--bg-app)] text-[color:var(--text-default)]">
      {/* The identity row is the shared primitive: the panel names itself, the
          file it is resolving is the scope beside it. The two-line band this
          replaced ran a second caption naming the two sides and the result — that each pane below already carries as its own
          title, and a hand-rolled save button beside it (2112). */}
      <PanelHeader
        title={words.resolveConflict}
        subtitle={state.conflict.relativePath}
        primaryAction={
          resolved ? null : (
            <PrimaryButton onClick={() => void saveResolved()} busy={state.saving}>
              {words.saveMarkResolved}
            </PrimaryButton>
          )
        }
      />
      {state.failure ? (
        <div className="shrink-0 px-3 pb-2">
          <InlineNotice
            tone={state.failure.kind === 'news' ? 'warn' : 'error'}
            noAction="control-beside"
            action={
              state.failure.kind === 'reload' ? (
                <OutlineButton size="sm" onClick={() => setAttempt((count) => count + 1)}>
                  {words.loadAgain}
                </OutlineButton>
              ) : undefined
            }
            title={state.failure.title}
            hint={state.failure.error.text}
            {...(state.failure.error.detail ? { detail: state.failure.error.detail } : {})}
          />
        </div>
      ) : null}
      {/* What is next, once this file is done: another file, or the end of the merge. */}
      <Disclosure open={resolved} className="shrink-0">
        <div role="status" className="flex flex-wrap items-center gap-2 px-3 pb-2 text-meta">
          <LifecycleGlyph state="done" live={false} />
          <span className="min-w-0 flex-1 text-[color:var(--text-default)] [overflow-wrap:anywhere]">
            {next ? words.savedMoreToGo(waiting.length) : words.savedAndMarkedResolved(operation)}
          </span>
          {next && onNext ? (
            <PrimaryButton size="sm" onClick={() => onNext(next.path, next.relativePath)}>
              {words.nextConflict(basename(next.relativePath))}
            </PrimaryButton>
          ) : operation && !next ? (
            <PrimaryButton size="sm" onClick={() => void finish()} busy={finishing}>
              {copy.panels.gitPanel.continueThe(operation)}
            </PrimaryButton>
          ) : null}
        </div>
      </Disclosure>

      {/* Wide enough, the two sides stand together and the conflicts beside the
          result. In a side pane they stack, so that no editor is a sliver. */}
      <div ref={sizeRef} className="group/resolver grid min-h-0 flex-1 grid-rows-[minmax(170px,32%)_minmax(0,1fr)]">
        {/* Rules here only where code meets code: an editor's gutter runs edge to
            edge, so the seams between the three editors and under each one's
            title keep a subtle line. The status line above them takes none. */}
        <div className="grid min-h-0 border-b border-[color:var(--border-subtle)] group-data-wide/resolver:grid-cols-2">
          <ConflictReadOnlyPane
            title={labels.ours}
            content={state.conflict.ours ?? ''}
            language={language}
            empty={words.thisSideHasNoVersion}
          />
          <ConflictReadOnlyPane
            title={labels.theirs}
            content={state.conflict.theirs ?? ''}
            language={language}
            empty={words.thisSideHasNoVersion}
          />
        </div>

        <div className="grid min-h-0 grid-rows-[minmax(0,40%)_minmax(0,1fr)] group-data-wide/resolver:grid-cols-[240px_minmax(0,1fr)] group-data-wide/resolver:grid-rows-1">
          <aside className="min-h-0 overflow-y-auto border-[color:var(--border-subtle)] group-data-wide/resolver:border-r bg-[color:var(--bg-surface)]">
            <Section title={words.conflicts} count={blocks.length} level={3} inset>
              {blocks.length === 0 ? (
                <div className="text-micro text-[color:var(--text-subtle)]">{words.noConflictMarkersRemain}</div>
              ) : (
                <div className="space-y-2">
                  {blocks.map((block) => (
                    <div
                      key={`${block.index}:${block.startOffset}`}
                      className="rounded-md border border-[color:var(--border-default)] bg-[color:var(--bg-surface-raised)] p-2"
                    >
                      <LinkButton
                        className="mb-1 text-meta"
                        aria-label={words.showConflict(block.index + 1)}
                        onClick={() => {
                          const at = blockLines[block.index]
                          if (at) editor?.revealLinesInCenter(at.from, at.to)
                        }}
                      >
                        {words.conflictAtLine(block.index + 1, blockLines[block.index]?.from ?? 1)}
                      </LinkButton>
                      <div className="flex flex-wrap gap-1 group-data-wide/resolver:grid">
                        <ConflictActionButton
                          label={labels.useOurs}
                          onClick={() => applyBlock(block.index, block.ours)}
                        />
                        <ConflictActionButton
                          label={labels.useTheirs}
                          onClick={() => applyBlock(block.index, block.theirs)}
                        />
                        <ConflictActionButton
                          label={words.useBoth}
                          onClick={() =>
                            applyBlock(block.index, combineConflictSides(block, lineEndingOf(state.content)))
                          }
                        />
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </Section>
          </aside>
          <section className="min-h-0 bg-[color:var(--bg-app)]">
            <MonacoEditor
              height="100%"
              beforeMount={configureMonacoLanguages}
              // See `remeasureWhenMonoFontLoads`: a fallback face measured at mount
              // puts the caret off the text once the mono face swaps in.
              onMount={(mounted, monaco) => {
                remeasureMonacoFontsOnLoad(mounted, monaco)
                setEditor(mounted)
              }}
              language={language}
              value={state.content}
              theme={monacoTheme}
              options={{
                // What is typed now would be gone when the file is read again.
                readOnly: finishing,
                fontSize: 13,
                fontFamily: codeFontFamily,
                minimap: { enabled: false },
                scrollBeyondLastLine: false,
                automaticLayout: true,
                wordWrap: 'off',
              }}
              onChange={(value) => updateContent(value ?? '')}
            />
          </section>
        </div>
      </div>
    </div>
  )
}

/** The line, from 1, that holds an offset. */
const lineAt = (content: string, offset: number): number => content.slice(0, offset).split('\n').length

function ConflictReadOnlyPane({
  title,
  content,
  language,
  empty,
}: {
  title: string
  content: string
  language?: string
  empty: string
}) {
  const monacoTheme = useMonacoBaseTheme()
  const codeFontFamily = useCodeFontFamily()
  return (
    <section className="flex min-h-0 flex-col border-r border-[color:var(--border-subtle)] last:border-r-0">
      <div className="shrink-0 border-b border-[color:var(--border-subtle)] bg-[color:var(--bg-surface)] px-3 py-1.5 text-meta font-semibold text-[color:var(--text-default)]">
        {title}
      </div>
      {content ? (
        <MonacoEditor
          height="100%"
          beforeMount={configureMonacoLanguages}
          onMount={remeasureMonacoFontsOnLoad}
          language={language}
          value={content}
          theme={monacoTheme}
          options={{
            readOnly: true,
            fontSize: 12,
            fontFamily: codeFontFamily,
            minimap: { enabled: false },
            scrollBeyondLastLine: false,
            automaticLayout: true,
            wordWrap: 'off',
            lineNumbers: 'on',
          }}
        />
      ) : (
        <div className="flex min-h-0 flex-1 items-center justify-center">
          <EmptyState density="list" title={empty} />
        </div>
      )}
    </section>
  )
}

// The take-a-side actions on a conflict hunk. On the kit's `sm` step, like
// every other labelled control in the Git surfaces: this ran the panel's
// private 28px/6px ramp, which is what put a Git button a pixel or two off
// every button beside it.
//
// Left alignment is a full-width CHILD rather than a `justify-start` on the
// button. The primitive already declares `justify-center`, and a second
// `justify-content` utility of equal specificity in `className` would leave
// which one wins to stylesheet order — the same trap the `tone` prop exists to
// close. A child that fills the line box sidesteps the question entirely.
function ConflictActionButton({ label, onClick }: { label: string; onClick: () => void }) {
  return (
    <GhostButton size="sm" onClick={onClick}>
      <span className="w-full text-left">{label}</span>
    </GhostButton>
  )
}
