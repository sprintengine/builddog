import React, { useCallback, useEffect, useId, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'

import type { FolderBrowserListing } from '../../../shared/web-client'
import { Checkbox } from '../components/ui/Checkbox'
import { FolderGlyph } from '../components/ui/FileTypeGlyph'
import { InlineNotice } from '../components/ui/InlineNotice'
import { Input } from '../components/ui/Input'
import { LoadingLine } from '../components/ui/LoadingLine'
import { Modal, ModalBody, ModalButton, ModalFooter, ModalHeader } from '../components/ui/Modal'
import { RowButton } from '../components/ui/RowButton'
import { copy } from '../../../shared/copy'
import { OutlineButton } from '../components/ui/Buttons'
import { plainError } from '../utils/plainError'
import { basename } from '../utils/paths'

// The folder picker a web tab shows where a desktop window opens the OS's own
// (phase 9 spec, 4.1 #7, 6.5). The folders are the server's, listed by the
// server: a browser has no paths of that machine to offer. Directories only,
// a typed path, a row up, and hidden folders on request.

type Browse = (input: { path?: string; showHidden?: boolean }) => Promise<FolderBrowserListing>

export function FolderBrowserDialog({
  browse,
  defaultPath,
  onDone,
}: {
  browse: Browse
  defaultPath?: string
  onDone: (path: string | null) => void
}): React.JSX.Element {
  const titleId = useId()
  const [listing, setListing] = useState<Extract<FolderBrowserListing, { ok: true }> | null>(null)
  const [typed, setTyped] = useState(defaultPath ?? '')
  const [error, setError] = useState<string | null>(null)
  const [showHidden, setShowHidden] = useState(false)
  const [loading, setLoading] = useState(false)
  const asked = useRef(0)
  // Typed since the last folder was asked for: what is being typed is the
  // person's, and a folder that arrives meanwhile does not replace it.
  const editing = useRef(false)

  /** List a folder. Answers its path, or null when it could not be opened or another was asked for since. */
  const open = useCallback(
    async (path: string | undefined, hidden: boolean): Promise<string | null> => {
      const ticket = ++asked.current
      editing.current = false
      setLoading(true)
      setError(null)
      try {
        const next = await browse({ ...(path ? { path } : {}), showHidden: hidden })
        if (ticket !== asked.current) return null
        if (next.ok) {
          setListing(next)
          if (!editing.current) setTyped(next.path)
          return next.path
        }
        setError(plainError(next.message).text)
      } catch (failure) {
        if (ticket === asked.current) setError(plainError(failure).text)
      } finally {
        if (ticket === asked.current) setLoading(false)
      }
      return null
    },
    [browse],
  )

  // The button takes the path in the field, which may not be the folder listed
  // under it: that one is opened first, so a path that is not there says so.
  const choose = async (): Promise<void> => {
    const wanted = typed.trim()
    if (listing && (!wanted || wanted === listing.path)) {
      onDone(listing.path)
      return
    }
    const opened = await open(wanted || undefined, showHidden)
    if (opened) onDone(opened)
  }

  useEffect(() => {
    void open(defaultPath, false)
  }, [open, defaultPath])

  return (
    <Modal open onClose={() => onDone(null)} labelledBy={titleId} size="standard" layout="panel">
      <ModalHeader titleId={titleId} title={copy.web.folderBrowserDialog.chooseAFolder} onClose={() => onDone(null)} />
      <ModalBody className="flex min-h-0 flex-1 flex-col gap-3">
        <form
          onSubmit={(event) => {
            event.preventDefault()
            void open(typed.trim() || undefined, showHidden)
          }}
        >
          <Input
            aria-label={copy.web.folderBrowserDialog.folderPath}
            value={typed}
            spellCheck={false}
            autoComplete="off"
            onChange={(event) => {
              editing.current = true
              setTyped(event.target.value)
            }}
          />
        </form>
        {error ? (
          <InlineNotice
            tone="error"
            title={error}
            action={
              <OutlineButton size="xs" onClick={() => void open(typed.trim() || undefined, showHidden)}>
                {copy.web.folderBrowserDialog.tryAgain}
              </OutlineButton>
            }
          />
        ) : null}
        <div
          role="list"
          aria-label={copy.web.folderBrowserDialog.folders}
          aria-busy={loading}
          className="min-h-0 flex-1 overflow-y-auto text-body"
        >
          {loading && !listing ? <LoadingLine label={copy.web.folderBrowserDialog.loadingFolders} /> : null}
          {listing?.parent ? (
            <div role="listitem">
              <RowButton onClick={() => void open(listing.parent ?? undefined, showHidden)}>
                <UpGlyph />
                <span className="min-w-0 flex-1 truncate">
                  {copy.web.folderBrowserDialog.upTo(basename(listing.parent) || listing.parent)}
                </span>
              </RowButton>
            </div>
          ) : null}
          {listing?.entries.map((entry) => (
            <div role="listitem" key={entry.path}>
              <RowButton onClick={() => void open(entry.path, showHidden)}>
                <FolderGlyph />
                <span className="min-w-0 flex-1 truncate">{entry.name}</span>
                {entry.project ? (
                  <span className="text-meta text-[color:var(--text-muted)]">
                    {copy.web.folderBrowserDialog.gitRepository}
                  </span>
                ) : entry.hint === 'not-a-project' ? (
                  <span className="text-meta text-[color:var(--text-subtle)]">
                    {copy.web.folderBrowserDialog.probablyNotAProject}
                  </span>
                ) : null}
              </RowButton>
            </div>
          ))}
          {listing && listing.entries.length === 0 ? (
            <p className="px-2 py-3 text-meta text-[color:var(--text-muted)]">
              {copy.web.folderBrowserDialog.noFoldersHere}
            </p>
          ) : null}
          {listing?.truncated ? (
            <p className="px-2 py-3 text-meta text-[color:var(--text-muted)]">
              {copy.web.folderBrowserDialog.showingTheFirst1000}
            </p>
          ) : null}
        </div>
        <Checkbox
          checked={showHidden}
          label={copy.web.folderBrowserDialog.showHiddenFolders}
          onChange={(next) => {
            setShowHidden(next)
            void open(listing?.path, next)
          }}
        />
      </ModalBody>
      <ModalFooter>
        <ModalButton onClick={() => onDone(null)}>{copy.web.folderBrowserDialog.cancel}</ModalButton>
        <ModalButton variant="primary" disabled={!listing && !typed.trim()} onClick={() => void choose()}>
          {copy.web.folderBrowserDialog.chooseThisFolder}
        </ModalButton>
      </ModalFooter>
    </Modal>
  )
}

function UpGlyph(): React.JSX.Element {
  return (
    <svg viewBox="0 0 16 16" fill="none" className="icon-sm shrink-0 text-[color:var(--text-muted)]" aria-hidden="true">
      <path
        d="M8 12.5v-9M4.5 7 8 3.5 11.5 7"
        stroke="currentColor"
        strokeWidth="1.4"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  )
}

/** Show the dialog over the app and settle with the chosen folder, or null when it was dismissed. */
export function pickServerFolder(browse: Browse, defaultPath?: string): Promise<string | null> {
  return new Promise((resolve) => {
    const host = document.createElement('div')
    document.body.append(host)
    const root = createRoot(host)
    const done = (path: string | null) => {
      root.unmount()
      host.remove()
      resolve(path)
    }
    root.render(<FolderBrowserDialog browse={browse} defaultPath={defaultPath} onDone={done} />)
  })
}
