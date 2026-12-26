import type React from 'react'
import type { DiffOnMount } from '@monaco-editor/react'
import type * as Monaco from 'monaco-editor'

import { copy as appCopy } from '../../../../shared/copy'
import type { GitRepoState } from '../../hooks/useGitStatus'
import type { DiffViewMode } from '../../store/slices/settingsSlice'
import { detectLanguage, isImageFile } from '../../utils/files'
import { configureMonacoLanguages } from '../../utils/patchLanguage'
import { DiffEditor } from '../editor/MonacoEditor'
import { EmptyState, InlineNotice, LoadingOverlay, RetryButton } from '../ui'
import type { DiffEditorHandle } from './diffEditorHandle'
import type { DiffFileItem } from './diffFileList'
import type { DiffSource } from './diffSource'
import { RibbonDiffEditor } from './RibbonDiffEditor'

// One file's diff: how it is read from the source, and what is drawn for it,
// which is one of the two editors or the words that say why there is none.

export type DiffContent =
  | { state: 'loading' }
  | { state: 'error'; message: string }
  | { state: 'binary' }
  | { state: 'too-large' }
  | { state: 'ready'; original: string; modified: string; language: string }

// Two reads of the same file that say the same thing. The live re-read below
// drops a result that matches what is on screen, so an unchanged file costs two
// file reads and no render — no model reset, no scroll jump, no diff recompute.
export function sameDiffContent(a: DiffContent, b: DiffContent): boolean {
  if (a.state !== b.state) return false
  if (a.state === 'ready' && b.state === 'ready') {
    return a.original === b.original && a.modified === b.modified && a.language === b.language
  }
  if (a.state === 'error' && b.state === 'error') return a.message === b.message
  return true
}

// One file's diff as the viewer draws it: the source's two sides, in the
// language that the file's name says. A picture is never read as text, but an
// SVG file is text, so its two sides are read and shown.
function isPictureFile(path: string): boolean {
  return isImageFile(path) && !/\.svg$/iu.test(path)
}

export async function loadDiffContent(read: DiffSource['read'], item: DiffFileItem): Promise<DiffContent> {
  const language = detectLanguage(item.relativePath)
  if (isPictureFile(item.path) || isPictureFile(item.relativePath)) {
    return { state: 'binary' }
  }
  const sides = await read(item)
  return sides.state === 'ready' ? { ...sides, language } : sides
}

// The aux window's empty states were their own dialect: bare centred
// mono text, no CTA, and copy a person is meant to READ rendered in
// `--text-disabled` — the ink of a dead control. They are the kit's `EmptyState`
// now; a failure is the kit's notice, because a failure is not an empty state.
export function CenteredMessage({ children }: { children: React.ReactNode }) {
  return <EmptyState title={children} />
}

export function CenteredError({ message, onRetry }: { message: string; onRetry?: () => void }) {
  return (
    <div className="flex h-full items-center justify-center px-6">
      <InlineNotice
        tone="error"
        className="max-w-md"
        // A source that cannot be asked says in its own words what would help.
        noAction="words-say"
        action={onRetry ? <RetryButton onClick={onRetry} /> : null}
      >
        {message}
      </InlineNotice>
    </div>
  )
}

/**
 * What the content becomes while the NEXT file's diff is being read.
 *
 * The answer is "the file you were looking at", and that is the whole of
 * finding 13. Routing a file step through `{ state: 'loading' }` made
 * `DiffBody` return the message component instead of the editor, which is a
 * different element type — so React unmounted Monaco and mounted it again on
 * every press of ↓. The live re-read path never did this: it swaps the two
 * texts under a mounted editor, and a file step is the same move with a
 * different pair of texts.
 *
 * A message is still the right answer where there is no editor to keep: the
 * first read of a window, and a step into another repository, where the diff on
 * screen is not merely stale but about somewhere else.
 */
export function contentAcrossTargetChange(previous: DiffContent, sameRepo: boolean): DiffContent {
  return previous.state === 'ready' && sameRepo ? previous : { state: 'loading' }
}

/**
 * Exported for `DiffViewerRemount.test.tsx`, which calls it as a plain
 * function (it holds no hooks, deliberately) and reads the element it returns.
 * The view decides the editor: side by side is the ribbon editor, and unified
 * is Monaco's own diff editor, so changing the view mounts the other one. Two
 * calls whose only difference is any other preference must return an element
 * of the same `type` and the same `key`, because that, and nothing else, is
 * what decides whether React remounts the editor.
 */
export function DiffBody({
  content,
  repoState,
  currentItem,
  view,
  onMount,
  onRibbonMount,
  monacoTheme,
  options,
  stepLoading,
  onRetry,
}: {
  content: DiffContent
  repoState: GitRepoState
  currentItem: DiffFileItem | null
  /** The view on screen, which is the person's choice unless a tour or a narrow window decides it. */
  view: DiffViewMode
  onMount: DiffOnMount
  onRibbonMount: (editor: DiffEditorHandle, monaco: typeof Monaco) => void
  monacoTheme: 'vs' | 'vs-dark'
  /** The construction options, already carrying the current preferences. */
  options: Monaco.editor.IStandaloneDiffEditorConstructionOptions
  /** A branch step's file list is still being read. */
  stepLoading?: boolean
  /** Reads the file on screen again after a failure. */
  onRetry?: () => void
}) {
  if (repoState === 'not-git')
    return <CenteredMessage>{appCopy.auxWindows.diffViewer.notAGitRepository}</CenteredMessage>
  if (!currentItem) {
    if (repoState === 'loading' || repoState === 'idle')
      return <LoadingOverlay label={appCopy.auxWindows.diffViewer.loadingChanges} />
    // `repoState` goes ready as soon as `git status` returns, which is well
    // before a step's own diff resolves. Without this the pane asserts "No
    // changed files." — confidently, and wrongly — for the whole of that read.
    if (stepLoading) return <LoadingOverlay label={appCopy.auxWindows.diffViewer.loadingChanges} />
    return <CenteredMessage>{appCopy.auxWindows.diffViewer.noChangedFiles}</CenteredMessage>
  }
  if (content.state === 'loading') return <LoadingOverlay label={appCopy.auxWindows.diffViewer.loadingDiff} />
  if (content.state === 'error') return <CenteredError message={content.message} onRetry={onRetry} />
  if (content.state === 'binary')
    return <CenteredMessage>{appCopy.auxWindows.diffViewer.binaryFileDiffNotShown}</CenteredMessage>
  if (content.state === 'too-large')
    return <CenteredMessage>{appCopy.auxWindows.diffViewer.fileIsTooLargeTo}</CenteredMessage>

  if (view === 'side-by-side')
    return (
      <RibbonDiffEditor
        theme={monacoTheme}
        original={content.original}
        modified={content.modified}
        language={content.language}
        options={options}
        onMount={onRibbonMount}
      />
    )
  return (
    <DiffEditor
      height="100%"
      beforeMount={configureMonacoLanguages}
      theme={monacoTheme}
      original={content.original}
      modified={content.modified}
      language={content.language}
      // The wrapper disposes the models BEFORE the editor on unmount, and
      // Monaco 0.55's diff widget asserts on a model that vanishes under it
      // ("TextModel got disposed before DiffEditorWidget model got reset").
      // Keep them, and dispose them after the editor is gone (see onMount).
      keepCurrentOriginalModel
      keepCurrentModifiedModel
      // NO `key` here, and none above: the other preferences reach Monaco
      // through `options` at construction and through `editor.updateOptions`
      // afterwards (diffToolbarModel), never through a new element. A key that
      // moved with them would dispose the models under the diff widget
      // mid-reset, which is the exact failure the workaround above exists for.
      options={options}
      onMount={onMount}
    />
  )
}
