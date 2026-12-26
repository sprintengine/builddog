import { chordLabel } from '../../commands/chordLabel'
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import MonacoEditor from '../editor/MonacoEditor'
import type * as Monaco from 'monaco-editor'
import { setUnsavedFiles } from '../../utils/unsavedFiles'
import { detectLanguage } from '../../utils/files'
import {
  isEditorBeingTyped,
  onEditorLandingQueued,
  peekEditorLanding,
  queueEditorLanding,
  revealEditorRange,
  takeEditorLanding,
} from '../../utils/agentEditorReveal'
import type { EditorRange } from '../../../../shared/editor-reveal'
import { remeasureMonacoFontsOnLoad, useCodeFontFamily } from '../../utils/fonts'
import { useMonacoBaseTheme } from '../../hooks/useAppTheme'
import { CodeEditorMenu, codeEditorMenuAt, type CodeEditorMenuAt } from '../panels/editor/CodeEditorMenu'
import { MarkdownPreview, markdownPreviewParts, type MarkdownPreviewPart } from '../panels/editor/MarkdownPreview'
import { configureMonacoLanguages } from '../../utils/patchLanguage'
import { TITLE_BAR_HEIGHT, TRAFFIC_LIGHT_INSET } from '../workspace/AppTitleBar'
import { WindowCloseButton } from '../workspace/WindowControls'
import {
  AgentEdge,
  EmptyState,
  GhostButton,
  IconButton,
  InlineNotice,
  OutlineButton,
  Tabs,
  TabsScroller,
  Tooltip,
  useConfirmDialog,
  type TabItem,
  LoadingOverlay,
  RetryButton,
} from '../ui'
import {
  createExternalFileLoadingBuffer,
  createExternalFileTab,
  isExternalFileBufferDirty,
  loadExternalFileBuffer,
  type ExternalFileBuffer,
  type ExternalFileTab,
} from './externalEditorFile'
import { EditorFileTree } from './EditorFileTree'
import { useAgentFileTrail } from '../panels/useAgentFileTrail'
import { normalizePathKey } from '../../hooks/useGitStatus'
import { readEditorTreePrefs, writeEditorTreePrefs, type EditorTreePrefs } from './editorTreePrefs'
import { FilesColumn, FilesColumnToggle } from './FilesColumn'
import { movedTreePath, splitTreePath } from '../../utils/fileTreeEntries'
import { isLetterKey } from '../../utils/keyboard'
import {
  applyDiskContentToEditor,
  classifyDiskChange,
  oneAtATime,
  readFileOnDisk,
  unseenDiskContent,
} from '../../utils/editorDiskSync'
import { watchFileOnDisk } from '../../utils/fileDiskWatch'
import {
  EditorDiskNotice,
  overwriteOnDiskConfirmation,
  type EditorDiskNoticeState,
} from '../panels/editor/EditorDiskNotice'
import { filesApi } from '../../studio/files'
import { gitApi } from '../../studio/git'
import { isPathOrChild, workspaceRelativePath } from '../../utils/paths'
import { copy as appCopy } from '../../../../shared/copy'
import { errorMessage } from '../../../../shared/errors'
import { canOpenAnyFile, pickAnyFile } from '../../utils/openAnyFile'

// Match EditorPanel: above this size the rendered preview is disabled and the
// file falls back to the Monaco source view so a huge document can't hang the
// markdown renderer.

// This window has no workspace shell, so its reveal landings share one key.
const EXTERNAL_WINDOW_LANDING_SCOPE = 'external-editor'

// One open file in the external editor window. Content is read off disk and
// edited in place; `saved` is the on-disk baseline used to derive the dirty dot.
type FileTab = ExternalFileTab
type FileBuffer = ExternalFileBuffer

type DiskNotice = EditorDiskNoticeState

type IncomingFile = {
  filePath: string
  fileName: string
  workspaceId: string
  // An agent's reveal: the lines to land on (highlighted, caret untouched),
  // and whether to add the tab behind the one the person is on.
  revealRange?: EditorRange | null
  revealBackground?: boolean
  /** An agent's open rather than the person's own. */
  revealByAgent?: boolean
  /** The folder the tree shows for this file; empty when the opener knew none. */
  rootPath: string
}

type Props = {
  // The most recent file the opener asked to show. `nonce` bumps on every
  // request (even a repeat of the same path) so re-opening focuses its tab.
  incoming: IncomingFile | null
  nonce: number
}

function isDirty(buffer: FileBuffer | undefined): boolean {
  return isExternalFileBufferDirty(buffer)
}

/**
 * The folder the tree shows for a tab. The opener's answer when it gave one —
 * the workspace's working root, resolved where the workspace is known. With
 * none (a window opened from somewhere that knew no workspace), the file's own
 * repository, and failing that its folder: never a blank tree.
 */
function useTreeRoot(tab: FileTab | null): string | null {
  const [resolved, setResolved] = useState<Record<string, string>>({})
  const path = tab?.path ?? null
  const given = tab?.rootPath ?? ''
  useEffect(() => {
    if (!path || given || resolved[path]) return
    let cancelled = false
    const folder = splitTreePath(path).directory || path
    void gitApi
      .getGitRepoRoot(folder)
      .catch(() => null)
      .then((repoRoot) => {
        if (cancelled) return
        setResolved((current) => ({ ...current, [path]: repoRoot || folder }))
      })
    return () => {
      cancelled = true
    }
  }, [given, path, resolved])
  if (!path) return null
  return given || resolved[path] || null
}

export default function ExternalEditorWindow({ incoming, nonce }: Props) {
  const isMac = window.api.platform === 'darwin'
  const monacoTheme = useMonacoBaseTheme()
  const codeFontFamily = useCodeFontFamily()
  const { confirm: confirmDialog } = useConfirmDialog()
  const [tabs, setTabs] = useState<FileTab[]>([])
  const [activePath, setActivePath] = useState<string | null>(null)
  const [buffers, setBuffers] = useState<Record<string, FileBuffer>>({})
  // Markdown files default to the rendered preview; the toggle drops to the
  // Monaco source view for editing, mirroring the in-app EditorPanel.
  const [markdownMode, setMarkdownMode] = useState<'preview' | 'source'>('preview')
  // The tree column: shown, and how wide. The window's own, in its own
  // localStorage key — never the shared settings (see editorTreePrefs.ts).
  const [treePrefs, setTreePrefs] = useState<EditorTreePrefs>(readEditorTreePrefs)
  const contentRef = useRef<HTMLDivElement>(null)
  const tabsRef = useRef<FileTab[]>([])
  tabsRef.current = tabs
  const activePathRef = useRef<string | null>(null)
  activePathRef.current = activePath
  const editorRef = useRef<Monaco.editor.IStandaloneCodeEditor | null>(null)
  const lastKeyAtRef = useRef(0)
  // Land an agent's range on the file on screen: now, when it is already
  // mounted, or from the mount that follows it becoming the active tab.
  const landActive = useCallback(() => {
    const editor = editorRef.current
    const path = activePathRef.current
    if (!editor || !path || !editor.getModel()) return
    const landing = takeEditorLanding(EXTERNAL_WINDOW_LANDING_SCOPE, path)
    if (!landing) return
    window.requestAnimationFrame(() => {
      if (editorRef.current === editor) revealEditorRange(editor, landing.range, { highlight: true, moveCaret: false })
    })
  }, [])
  useEffect(() => onEditorLandingQueued(landActive), [landActive])
  const buffersRef = useRef<Record<string, FileBuffer>>({})
  buffersRef.current = buffers
  const [diskNotices, setDiskNotices] = useState<Record<string, DiskNotice>>({})
  const setDiskNotice = useCallback((path: string, notice: DiskNotice | null) => {
    setDiskNotices((prev) => {
      if (!notice) {
        if (!(path in prev)) return prev
        const next = { ...prev }
        delete next[path]
        return next
      }
      return { ...prev, [path]: notice }
    })
  }, [])

  // Puts what is on disk into a tab: into the editor first when the tab is on
  // screen, as an edit over just the lines that changed (caret, scroll and undo
  // survive it), then into the buffer as both the text and its saved baseline.
  const takeDiskContent = useCallback(
    (path: string, content: string) => {
      const editor = editorRef.current
      if (editor && activePathRef.current === path) applyDiskContentToEditor(editor, content)
      setBuffers((prev) => {
        const current = prev[path]
        if (!current || current.kind !== 'text') return prev
        return { ...prev, [path]: { ...current, value: content, saved: content } }
      })
      setDiskNotice(path, null)
    },
    [setDiskNotice],
  )

  // One tab against the file on disk, after its folder watch said it may have
  // changed. `saved` is the baseline: what the tab last read or wrote.
  const syncTabWithDisk = useCallback(
    async (path: string) => {
      const read = await readFileOnDisk(filesApi, path)
      const buffer = buffersRef.current[path]
      if (!tabsRef.current.some((tab) => tab.path === path)) return
      if (!buffer || buffer.kind !== 'text' || buffer.loading || buffer.error) return
      if (read.kind === 'unreadable') return
      if (read.kind === 'missing') {
        setDiskNotice(path, { kind: 'deleted' })
        return
      }
      const change = classifyDiskChange({
        disk: read.content,
        buffer: buffer.value,
        baseline: buffer.saved,
        dirty: isDirty(buffer),
      })
      if (change === 'reload') {
        takeDiskContent(path, read.content)
        return
      }
      if (change === 'conflict') {
        setDiskNotice(path, { kind: 'changed', content: read.content })
        return
      }
      if (change === 'in-sync') {
        setBuffers((prev) => {
          const current = prev[path]
          if (!current || current.kind !== 'text') return prev
          return { ...prev, [path]: { ...current, saved: read.content } }
        })
      }
      setDiskNotice(path, null)
    },
    [setDiskNotice, takeDiskContent],
  )
  const syncTabWithDiskRef = useRef(syncTabWithDisk)
  syncTabWithDiskRef.current = syncTabWithDisk

  // Every text tab watches its file, through the folder watch it shares with
  // the other tabs in that folder; a closed tab stops. A folder that cannot be
  // watched (an SSH machine's) leaves its tabs as they were.
  const diskWatchesRef = useRef(new Map<string, () => void>())
  useEffect(() => {
    const watches = diskWatchesRef.current
    const wanted = new Set(tabs.filter((tab) => tab.kind === 'text').map((tab) => tab.path))
    for (const [path, stop] of watches) {
      if (wanted.has(path)) continue
      stop()
      watches.delete(path)
    }
    for (const path of wanted) {
      if (watches.has(path)) continue
      watches.set(
        path,
        watchFileOnDisk(
          path,
          oneAtATime(() => syncTabWithDiskRef.current(path)),
        ),
      )
    }
  }, [tabs])
  useEffect(() => {
    const watches = diskWatchesRef.current
    return () => {
      for (const stop of watches.values()) stop()
      watches.clear()
    }
  }, [])

  const loadBuffer = useCallback((tab: FileTab) => {
    setBuffers((prev) => ({ ...prev, [tab.path]: createExternalFileLoadingBuffer(tab.kind) }))
    void loadExternalFileBuffer(tab.path, tab.kind, filesApi).then((buffer) => {
      setBuffers((prev) => ({ ...prev, [tab.path]: buffer }))
    })
  }, [])

  // Add (or focus) the incoming file as a tab whenever the opener sends one.
  useEffect(() => {
    if (!incoming) return
    const { filePath, fileName, workspaceId, rootPath } = incoming
    if (incoming.revealRange) {
      queueEditorLanding(EXTERNAL_WINDOW_LANDING_SCOPE, filePath, {
        range: incoming.revealRange,
        takeFocus: false,
        highlight: true,
      })
    }
    // Behind the person's tab when they are typing — in the main window (the
    // opener says so) or here, in this window's own editor, which the opener
    // cannot see. In front otherwise.
    const typingHere = isEditorBeingTyped(editorRef.current, lastKeyAtRef.current)
    const keepCurrent =
      (incoming.revealBackground || (incoming.revealByAgent && typingHere)) &&
      activePathRef.current !== null &&
      activePathRef.current !== filePath
    if (!keepCurrent) setActivePath(filePath)
    if (!tabsRef.current.some((tab) => tab.path === filePath)) {
      const tab = createExternalFileTab({ path: filePath, name: fileName, workspaceId, rootPath })
      setTabs((prev) => [...prev, tab])
      loadBuffer(tab)
    }
  }, [nonce])

  const activeTab = tabs.find((tab) => tab.path === activePath) ?? null
  // The files an agent in this workspace is reading or editing, as the Files
  // tree marks them: their tabs wear the agent pill, and the editor showing
  // one wears the agent edge.
  const agentTrail = useAgentFileTrail(activeTab?.workspaceId ?? tabs[0]?.workspaceId ?? '', null)
  const agentHere = (path: string): boolean => agentTrail.marks.has(normalizePathKey(path))
  const activeAgentHere = activePath !== null && agentHere(activePath)
  const treeRoot = useTreeRoot(activeTab)

  const updateTreePrefs = useCallback((next: EditorTreePrefs) => {
    setTreePrefs(next)
    writeEditorTreePrefs(next)
  }, [])

  // A file picked in the tree opens here, as a tab, under the root the tree is
  // showing — so the tree stays on that root when the new tab becomes active.
  const openFromTree = useCallback(
    (path: string, name: string) => {
      setActivePath(path)
      if (tabsRef.current.some((tab) => tab.path === path)) return
      const tab = createExternalFileTab({
        path,
        name,
        workspaceId: activeTab?.workspaceId ?? '',
        rootPath: treeRoot ?? '',
      })
      setTabs((prev) => [...prev, tab])
      loadBuffer(tab)
    },
    [activeTab?.workspaceId, loadBuffer, treeRoot],
  )

  // Escape in the tree: the keyboard goes back to the file — Monaco when it is
  // showing, else the preview or image it is showing instead.
  const returnFocusToEditor = useCallback(() => {
    if (editorRef.current) {
      editorRef.current.focus()
      return
    }
    contentRef.current?.focus()
  }, [])

  // The menu of the file it was opened on: another file coming forward closes it.
  const [editorMenu, setEditorMenu] = useState<CodeEditorMenuAt | null>(null)
  useEffect(() => setEditorMenu(null), [activePath])

  const activeBuffer = activePath ? buffers[activePath] : undefined
  const activeTextBuffer = activeBuffer && !activeBuffer.loading && activeBuffer.kind === 'text' ? activeBuffer : null
  const isMarkdown = activeTab ? detectLanguage(activeTab.name) === 'markdown' : false
  const previewText = isMarkdown && markdownMode === 'preview' ? (activeTextBuffer?.value ?? null) : null
  const previewParts = useMemo(() => (previewText === null ? null : markdownPreviewParts(previewText)), [previewText])
  const markdownPreviewTooLarge = previewText !== null && previewParts === null
  const showPreview = previewParts !== null

  // Land on the rendered preview each time a markdown file becomes active, so
  // opening one shows the formatted document rather than the last source view.
  useEffect(() => {
    // A file an agent opened at lines lands in the source, where lines are.
    if (isMarkdown) {
      setMarkdownMode(activePath && peekEditorLanding(EXTERNAL_WINDOW_LANDING_SCOPE, activePath) ? 'source' : 'preview')
    }
  }, [activePath, isMarkdown])

  const closeTab = useCallback(
    (path: string) => {
      setTabs((prev) => {
        const next = prev.filter((tab) => tab.path !== path)
        if (next.length === 0) {
          void window.api.windowClose()
          return prev
        }
        setActivePath((current) => {
          if (current !== path) return current
          const closedIndex = prev.findIndex((tab) => tab.path === path)
          const neighbor = next[Math.min(closedIndex, next.length - 1)]
          return neighbor?.path ?? null
        })
        return next
      })
      setBuffers((prev) => {
        const next = { ...prev }
        delete next[path]
        return next
      })
      setDiskNotice(path, null)
    },
    [setDiskNotice],
  )

  // Studio deleted a file or folder from another window (the Files panel's Move
  // to Trash): its clean tabs close, as that window's
  // own tabs did. A tab with unsaved edits stays, under the watch's "Deleted on
  // disk" notice, so the edits can still be saved somewhere.
  useEffect(() => {
    if (typeof window.api.onPathsRemoved !== 'function') return
    return window.api.onPathsRemoved((removed) => {
      for (const tab of tabsRef.current) {
        if (!removed.some((path) => isPathOrChild(tab.path, path))) continue
        if (isDirty(buffersRef.current[tab.path])) continue
        closeTab(tab.path)
      }
    })
  }, [closeTab])

  // Answers whether the tab is saved now: false when the person kept the
  // version on disk instead, or the write failed.
  const saveBuffer = useCallback(
    async (path: string): Promise<boolean> => {
      const before = buffersRef.current[path]
      if (!before || before.kind !== 'text' || before.loading || !isDirty(before)) return true
      // A file that changed on disk since this tab last read or wrote it, which
      // the watch has not reported yet or cannot (an SSH machine's folder), is
      // not written over without asking.
      const unseen = unseenDiskContent(await readFileOnDisk(filesApi, path), before.saved, before.value)
      if (unseen !== null) {
        const tab = tabsRef.current.find((candidate) => candidate.path === path)
        const overwrite = await confirmDialog(overwriteOnDiskConfirmation(tab?.name ?? path))
        if (!overwrite) {
          setDiskNotice(path, { kind: 'changed', content: unseen })
          return false
        }
      }
      const buffer = buffersRef.current[path]
      if (!buffer || buffer.kind !== 'text' || buffer.loading) return false
      const value = buffer.value
      const previousSaved = buffer.saved
      // The baseline moves before the write, so the watch event the write itself
      // causes reads as this tab's own save and not as someone else's edit.
      setBuffers((prev) => {
        const current = prev[path]
        if (!current || current.kind !== 'text') return prev
        return { ...prev, [path]: { ...current, saved: value } }
      })
      try {
        // The workspace's folder, when the opener named one, so the save does
        // not follow a link out of it.
        const tab = tabsRef.current.find((candidate) => candidate.path === path)
        const root = tab?.rootPath
        // A save the person made: the extensions' save hooks may change what
        // is written (the buffer takes it, unless typed into meanwhile) or refuse it.
        const written = await filesApi.writefile(path, value, {
          roots: root ? [root] : [],
          save: {
            ...(tab?.workspaceId ? { workspaceId: tab.workspaceId } : {}),
            languageId: detectLanguage(tab?.name ?? path),
          },
        })
        if (written.text !== undefined) {
          const text = written.text
          setBuffers((prev) => {
            const current = prev[path]
            if (!current || current.kind !== 'text') return prev
            return { ...prev, [path]: { ...current, saved: text, ...(current.value === value ? { value: text } : {}) } }
          })
        }
        setDiskNotice(path, null)
        return true
      } catch (error) {
        setBuffers((prev) => {
          const current = prev[path]
          if (!current || current.kind !== 'text') return prev
          return { ...prev, [path]: { ...current, saved: previousSaved } }
        })
        setDiskNotice(path, { kind: 'refused', message: errorMessage(error) })
        return false
      }
    },
    [confirmDialog, setDiskNotice],
  )

  const saveActive = useCallback(() => {
    if (activePath) void saveBuffer(activePath)
  }, [activePath, saveBuffer])

  const dockActive = useCallback(async () => {
    if (!activeTab) return
    // Persist pending edits before docking so the workspace tab (which reloads
    // from disk) reflects them — docking moves the file, it does not discard work.
    // Not saved (the person kept the version on disk, or the write failed):
    // the docked tab would read disk and the edits here would be lost.
    if (!(await saveBuffer(activeTab.path))) return
    await window.api.dockFileToWorkspace({
      workspaceId: activeTab.workspaceId,
      path: activeTab.path,
      name: activeTab.name,
    })
    closeTab(activeTab.path)
  }, [activeTab, closeTab, saveBuffer])

  // Closed from its title bar, reloaded, or gone with a quit, the window asks first.
  useEffect(() => {
    setUnsavedFiles(tabs.filter((tab) => isDirty(buffers[tab.path])).map((tab) => tab.name))
  }, [buffers, tabs])
  useEffect(() => () => setUnsavedFiles([]), [])

  // The whole window, however many tabs it holds. Where Escape refuses outright
  // while anything is unsaved, a click on Close is a deliberate choice, so it
  // asks once — naming what would be lost — instead of doing nothing.
  const closeWindow = useCallback(async () => {
    const unsaved = tabsRef.current.filter((tab) => isDirty(buffersRef.current[tab.path]))
    if (unsaved.length > 0) {
      const confirmed = await confirmDialog({
        title: appCopy.auxWindows.externalEditorWindow.closeTheEditorWindow,
        body:
          unsaved.length === 1
            ? appCopy.auxWindows.externalEditorWindow.hasUnsavedChangesClosingDiscards(unsaved[0].name)
            : appCopy.auxWindows.externalEditorWindow.filesHaveUnsavedChangesClosing(unsaved.length),
        confirmLabel: appCopy.auxWindows.externalEditorWindow.discardAndClose,
        tone: 'danger',
      })
      if (!confirmed) return
    }
    // Answered here, so the window's own guard has nothing left to ask about.
    setUnsavedFiles([])
    void window.api.windowClose()
  }, [confirmDialog])

  // Cmd/Ctrl+S saves the active file; Escape dismisses the window. Escape is
  // guarded by the same no-silent-discard rule the tab close affordance uses:
  // with unsaved edits in any tab it does nothing, so the file is saved or
  // docked first rather than lost to a single keypress.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if ((event.metaKey || event.ctrlKey) && isLetterKey(event, 's')) {
        event.preventDefault()
        saveActive()
        return
      }
      // ⌘O here, where no chat or workspace chord competes for it.
      if ((event.metaKey || event.ctrlKey) && !event.shiftKey && !event.altKey && isLetterKey(event, 'o')) {
        if (!canOpenAnyFile()) return
        event.preventDefault()
        void openAnyFileRef.current()
        return
      }
      if (event.key === 'Escape') {
        // Inside the files column Escape means "back to the file", never
        // "close the window" — whichever of its controls has focus.
        if (event.target instanceof Element && event.target.closest('#editor-window-files')) return
        if (tabsRef.current.some((tab) => isDirty(buffersRef.current[tab.path]))) return
        event.preventDefault()
        void window.api.windowClose()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [saveActive])

  // The tree's switch: first in the band over the column it opens, the same
  // mark and the same place as the app sidebar's. With the column hidden it
  // leads the tab strip instead.
  const filesToggle = (
    <FilesColumnToggle
      prefs={treePrefs}
      onPrefsChange={updateTreePrefs}
      showLabel={appCopy.auxWindows.externalEditorWindow.showFiles}
      hideLabel={appCopy.auxWindows.externalEditorWindow.hideFiles}
      columnId="editor-window-files"
    />
  )

  // Open file…: any one file on this computer, from its open dialog, as a tab
  // here, in this workspace's folder or not. A file outside the tree's folder
  // shows as its pinned "Outside this workspace" row, and the tree stays where
  // it is. A shell with no open dialog offers no button.
  const openFileOffered = canOpenAnyFile()
  const openAnyFileHere = useCallback(async () => {
    const start = activePathRef.current ? splitTreePath(activePathRef.current).directory : undefined
    const path = await pickAnyFile(start || undefined)
    if (path) openFromTree(path, splitTreePath(path).name || path)
  }, [openFromTree])
  const openAnyFileRef = useRef(openAnyFileHere)
  openAnyFileRef.current = openAnyFileHere
  const openFileButton = openFileOffered ? (
    <Tooltip
      content={appCopy.auxWindows.externalEditorWindow.openFileShortcut(chordLabel('Primary+O'))}
      placement="bottom"
    >
      <IconButton
        onClick={() => void openAnyFileHere()}
        aria-label={appCopy.auxWindows.externalEditorWindow.openFile}
        className="app-no-drag shrink-0"
      >
        <svg viewBox="0 0 16 16" fill="none" className="icon-sm" aria-hidden="true">
          <path
            d="M9 2.5H4.5a1 1 0 0 0-1 1v9a1 1 0 0 0 1 1h7a1 1 0 0 0 1-1V6L9 2.5z"
            stroke="currentColor"
            strokeWidth="1.4"
            strokeLinejoin="round"
          />
          <path
            d="M8 11V7.5M6.5 9 8 7.5 9.5 9"
            stroke="currentColor"
            strokeWidth="1.4"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      </IconButton>
    </Tooltip>
  ) : null

  const tabItems: TabItem[] = tabs.map((tab) => {
    const agent = agentHere(tab.path)
    return {
      id: tab.path,
      label: tab.name,
      tooltip: tab.path,
      closeLabel: appCopy.auxWindows.externalEditorWindow.close(tab.name),
      agent,
      ...(agent ? { ariaLabel: appCopy.auxWindows.externalEditorWindow.anAgentIsUsingThis(tab.name) } : {}),
      modified: isDirty(buffers[tab.path]),
      modifiedLabel: appCopy.auxWindows.externalEditorWindow.unsavedChanges,
    }
  })

  // Two columns, one line between them (2026-11-27). The files column runs
  // from the window's top to its foot, with the traffic lights in its top
  // corner; the tabs are the editor column's own band, over the file they
  // switch. The window used to lay a full-width title strip over both, ruled
  // off from them, with a second rule under the tree's heading: four lines
  // where the eye needs one.
  return (
    <div className="flex h-screen w-screen bg-[color:var(--bg-surface)] text-[color:var(--text-default)]">
      {treePrefs.visible ? (
        <FilesColumn
          prefs={treePrefs}
          onPrefsChange={updateTreePrefs}
          id="editor-window-files"
          label={appCopy.auxWindows.externalEditorWindow.files}
          resizeLabel={appCopy.auxWindows.externalEditorWindow.resizeFiles}
          onKeyDown={(event) => {
            if (event.key !== 'Escape' || event.defaultPrevented) return
            event.preventDefault()
            returnFocusToEditor()
          }}
        >
          {/* The window's top band over this column: it drags the window,
                and on macOS leaves the traffic lights their corner. */}
          <div
            className={`app-drag flex ${TITLE_BAR_HEIGHT} shrink-0 items-center gap-1 pr-1.5 ${
              isMac ? TRAFFIC_LIGHT_INSET : 'pl-2'
            }`}
          >
            {filesToggle}
            <div className="min-w-0 flex-1 self-stretch" aria-hidden="true" />
            {openFileButton}
          </div>
          <EditorFileTree
            rootPath={treeRoot}
            workspaceId={activeTab?.workspaceId ?? null}
            outsideLabel={
              activeTab?.rootPath
                ? appCopy.auxWindows.externalEditorWindow.outsideThisWorkspace
                : appCopy.auxWindows.externalEditorWindow.outsideThisFolder
            }
            activePath={activePath}
            onOpenFile={openFromTree}
            onReturnFocus={returnFocusToEditor}
            // A rename or move from the tree's menu: this window's tabs, and
            // what they hold, follow the file to where it went — the
            // workspace window's own tabs are its business, not this one's.
            onPathMoved={(fromPath, toPath) => {
              const move = (path: string) => movedTreePath(path, fromPath, toPath)
              const rekey = <T,>(record: Record<string, T>): Record<string, T> =>
                Object.fromEntries(Object.entries(record).map(([path, value]) => [move(path), value]))
              setTabs((prev) =>
                prev.map((tab) =>
                  move(tab.path) === tab.path
                    ? tab
                    : { ...tab, path: move(tab.path), name: splitTreePath(move(tab.path)).name },
                ),
              )
              setBuffers(rekey)
              setDiskNotices(rekey)
              setActivePath((current) => (current ? move(current) : current))
            }}
          />
        </FilesColumn>
      ) : null}
      <div className="flex min-h-0 min-w-0 flex-1 flex-col">
        <div
          className={`app-drag flex ${TITLE_BAR_HEIGHT} shrink-0 items-center gap-1 ${
            // With the files column hidden this band is the window's top-left
            // corner, and the traffic lights are in it.
            !treePrefs.visible && isMac ? TRAFFIC_LIGHT_INSET : 'pl-2'
          } ${
            // The close caption fills the right-hand corner on win/linux, so
            // the band's own end padding would only push it off the edge.
            isMac ? 'pr-2' : ''
          }`}
        >
          {treePrefs.visible ? null : filesToggle}
          {treePrefs.visible ? null : openFileButton}
          <TabsScroller className="flex min-w-0 flex-1 items-center self-stretch">
            <Tabs
              ariaLabel={appCopy.auxWindows.externalEditorWindow.openFiles}
              className="app-no-drag"
              idPrefix="editor-window"
              items={tabItems}
              value={activePath ?? ''}
              onChange={(path) => setActivePath(path)}
              onCloseItem={closeTab}
              onItemAuxClick={(path, event) => {
                if (event.button !== 1 || isDirty(buffersRef.current[path])) return
                event.preventDefault()
                closeTab(path)
              }}
              borderless
            />
          </TabsScroller>
          {/* Only while there is something to save: its going is how a save shows that it landed. */}
          {activePath && isDirty(buffers[activePath]) ? (
            <Tooltip
              content={appCopy.auxWindows.externalEditorWindow.saveWith(chordLabel('Primary+S'))}
              placement="bottom"
            >
              <OutlineButton size="xs" onClick={saveActive} className="app-no-drag shrink-0">
                {appCopy.auxWindows.externalEditorWindow.save}
              </OutlineButton>
            </Tooltip>
          ) : null}
          <GhostButton
            size="xs"
            onClick={() => void dockActive()}
            disabled={!activeTab}
            className="app-no-drag shrink-0"
          >
            <svg viewBox="0 0 16 16" fill="none" className="icon-sm" aria-hidden="true">
              <rect x="2.5" y="3" width="11" height="10" rx="1.5" stroke="currentColor" strokeWidth="1.4" />
              <path d="M6 3v10" stroke="currentColor" strokeWidth="1.4" />
            </svg>
            {appCopy.auxWindows.externalEditorWindow.dockIntoWorkspace}
          </GhostButton>
          {/* The window is frameless on win/linux, so it draws its own way
                out; macOS keeps its native traffic lights on the left. */}
          {isMac ? null : (
            <div className="app-no-drag flex shrink-0 items-stretch self-stretch">
              <WindowCloseButton onClick={() => void closeWindow()} />
            </div>
          )}
        </div>
        {activePath && diskNotices[activePath] ? (
          <EditorDiskNotice
            notice={diskNotices[activePath]}
            onSaveAgain={saveActive}
            onReload={() => {
              const path = activePath
              void readFileOnDisk(filesApi, path).then((read) => {
                if (read.kind === 'content') takeDiskContent(path, read.content)
                else if (read.kind === 'missing') setDiskNotice(path, { kind: 'deleted' })
              })
            }}
            onKeepMine={() => {
              // What is on disk becomes the baseline: the notice goes, the
              // tab stays unsaved, and the next save overwrites on purpose.
              const notice = diskNotices[activePath]
              const path = activePath
              if (notice?.kind === 'changed') {
                setBuffers((prev) => {
                  const current = prev[path]
                  if (!current || current.kind !== 'text') return prev
                  return { ...prev, [path]: { ...current, saved: notice.content } }
                })
              }
              setDiskNotice(path, null)
            }}
          />
        ) : null}
        <div ref={contentRef} tabIndex={-1} className="relative min-h-0 min-w-0 flex-1 outline-none">
          {isMarkdown && activeTextBuffer ? (
            <div className="absolute right-3 top-3 z-[var(--z-sticky)]">
              <Tooltip
                content={
                  markdownPreviewTooLarge
                    ? appCopy.auxWindows.externalEditorWindow.markdownPreviewDisabledForLarge
                    : showPreview
                      ? appCopy.auxWindows.externalEditorWindow.editMarkdownSource
                      : appCopy.auxWindows.externalEditorWindow.previewMarkdown
                }
                placement="bottom"
              >
                <IconButton
                  aria-label={
                    showPreview
                      ? appCopy.auxWindows.externalEditorWindow.editMarkdownSource
                      : appCopy.auxWindows.externalEditorWindow.previewMarkdown
                  }
                  onClick={() => setMarkdownMode((mode) => (mode === 'preview' ? 'source' : 'preview'))}
                  disabled={markdownPreviewTooLarge}
                  className="border border-[color:var(--border-default)] bg-[color:var(--bg-surface-raised)]"
                >
                  {showPreview ? (
                    <svg viewBox="0 0 16 16" className="icon-sm" fill="none" aria-hidden="true">
                      <path
                        d="M2.5 11.75L2.5 13.5h1.75L12 5.75 10.25 4 2.5 11.75z"
                        stroke="currentColor"
                        strokeWidth="1.4"
                        strokeLinejoin="round"
                      />
                      <path d="M9.25 5L11 6.75" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" />
                    </svg>
                  ) : (
                    <svg viewBox="0 0 16 16" className="icon-sm" fill="none" aria-hidden="true">
                      <path
                        d="M1.5 8s2.5-4 6.5-4 6.5 4 6.5 4-2.5 4-6.5 4S1.5 8 1.5 8z"
                        stroke="currentColor"
                        strokeWidth="1.4"
                        strokeLinejoin="round"
                      />
                      <circle cx="8" cy="8" r="1.75" stroke="currentColor" strokeWidth="1.4" />
                    </svg>
                  )}
                </IconButton>
              </Tooltip>
            </div>
          ) : null}
          {renderBody(
            activeTab,
            activeBuffer,
            activePath,
            setBuffers,
            previewParts,
            monacoTheme,
            codeFontFamily,
            loadBuffer,
            (editor) => {
              editorRef.current = editor
              editor.onDidDispose(() => {
                if (editorRef.current === editor) editorRef.current = null
              })
              editor.onKeyDown(() => {
                lastKeyAtRef.current = Date.now()
              })
              landActive()
            },
            (event) => {
              if (!editorRef.current) return
              event.preventDefault()
              setEditorMenu(codeEditorMenuAt(event, editorRef.current))
            },
          )}
          {editorMenu && activeTab ? (
            <CodeEditorMenu
              at={editorMenu}
              editor={() => editorRef.current}
              name={activeTab.name}
              path={activeTab.path}
              relativePath={workspaceRelativePath(treeRoot, activeTab.path)}
              onClose={() => setEditorMenu(null)}
            />
          ) : null}
          {activeAgentHere ? <AgentEdge /> : null}
        </div>
      </div>
    </div>
  )
}

function renderBody(
  activeTab: FileTab | null,
  buffer: FileBuffer | undefined,
  activePath: string | null,
  setBuffers: React.Dispatch<React.SetStateAction<Record<string, FileBuffer>>>,
  previewParts: MarkdownPreviewPart[] | null,
  monacoTheme: 'vs' | 'vs-dark',
  codeFontFamily: string,
  onReload: (tab: FileTab) => void,
  onEditorMount?: (editor: Monaco.editor.IStandaloneCodeEditor) => void,
  onContextMenu?: (event: React.MouseEvent) => void,
): React.ReactNode {
  // Kit states, not the window's own dialect: the sentences a person
  // reads are `EmptyState` copy rather than `--text-disabled` mono, and a read
  // failure is the kit's notice.
  if (!activeTab || !activePath) {
    return <EmptyState title={appCopy.auxWindows.externalEditorWindow.noFileOpen} />
  }
  if (!buffer || buffer.loading) {
    return <LoadingOverlay label={appCopy.auxWindows.externalEditorWindow.loading} />
  }
  if (buffer.error) {
    return (
      <div className="flex h-full items-center justify-center px-6">
        <InlineNotice tone="error" className="max-w-md" action={<RetryButton onClick={() => onReload(activeTab)} />}>
          {buffer.error}
        </InlineNotice>
      </div>
    )
  }
  if (buffer.kind === 'image') {
    if (!buffer.dataUrl) {
      return <LoadingOverlay label={appCopy.auxWindows.externalEditorWindow.loadingImage} />
    }
    return (
      <div className="flex h-full flex-col bg-[color:var(--bg-app)]">
        <div className="flex min-h-0 flex-1 items-center justify-center overflow-auto p-6">
          <img
            src={buffer.dataUrl}
            alt={activeTab.name}
            className="max-h-full max-w-full object-contain"
            draggable={false}
          />
        </div>
      </div>
    )
  }
  if (previewParts) {
    return (
      <div className="markdown-file-preview h-full overflow-y-auto bg-[color:var(--bg-app)] px-8 pb-8 pt-8 [scrollbar-gutter:stable]">
        <div className="mx-auto max-w-4xl">
          <MarkdownPreview key={activePath} parts={previewParts} />
        </div>
      </div>
    )
  }
  return (
    <div className="h-full" onContextMenu={onContextMenu}>
      <MonacoEditor
        key={activePath}
        height="100%"
        beforeMount={configureMonacoLanguages}
        theme={monacoTheme}
        language={detectLanguage(activeTab.name)}
        value={buffer.value}
        // A window opened moments ago may have measured a fallback face; see
        // `remeasureWhenMonoFontLoads` for why the caret drifts until it does.
        onMount={(editor, monaco) => {
          remeasureMonacoFontsOnLoad(editor, monaco)
          onEditorMount?.(editor)
        }}
        options={{
          fontSize: 13,
          fontFamily: codeFontFamily,
          minimap: { enabled: false },
          scrollBeyondLastLine: false,
          automaticLayout: true,
          tabSize: 2,
          contextmenu: false,
        }}
        onChange={(value) => {
          if (value === undefined) return
          setBuffers((prev) => {
            const current = prev[activePath]
            if (!current || current.kind !== 'text') return prev
            return { ...prev, [activePath]: { ...current, value } }
          })
        }}
      />
    </div>
  )
}
