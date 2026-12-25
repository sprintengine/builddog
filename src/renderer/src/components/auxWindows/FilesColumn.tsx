import React, { useRef, useState, type JSX } from 'react'

import { IconButton, Tooltip } from '../ui'
import { startColumnResizeDrag } from '../workspace/columnResizeDrag'
import {
  EDITOR_TREE_DEFAULT_WIDTH,
  EDITOR_TREE_MAX_WIDTH,
  EDITOR_TREE_MIN_WIDTH,
  clampEditorTreeWidth,
  type EditorTreePrefs,
} from './editorTreePrefs'

// The files column of the editor window and of the diff viewer: the column a
// file tree stands in, left of the text, and the button that shows and hides it.

type ColumnPrefs = {
  prefs: EditorTreePrefs
  onPrefsChange: (next: EditorTreePrefs) => void
}

const RESIZE_STEP = 16

/** Resizable by its right edge, and never more than half the window: the file is the point. */
export function FilesColumn({
  prefs,
  onPrefsChange,
  id,
  label,
  resizeLabel,
  onKeyDown,
  children,
}: ColumnPrefs & {
  id?: string
  label: string
  resizeLabel: string
  onKeyDown?: (event: React.KeyboardEvent) => void
  children: React.ReactNode
}): JSX.Element {
  const columnRef = useRef<HTMLElement>(null)
  const dragWidthRef = useRef<number | null>(null)
  const [resizing, setResizing] = useState(false)
  const setWidth = (width: number): void => onPrefsChange({ ...prefs, width: clampEditorTreeWidth(width) })

  const onResizePointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return
    const startX = event.clientX
    const startWidth = dragWidthRef.current ?? prefs.width
    dragWidthRef.current = startWidth
    setResizing(true)
    // Left-docked, so dragging the right edge RIGHT widens it.
    startColumnResizeDrag(event, {
      onDrag: (clientX) => {
        const next = clampEditorTreeWidth(startWidth + (clientX - startX))
        dragWidthRef.current = next
        if (columnRef.current) columnRef.current.style.width = `${next}px`
      },
      onDragEnd: () => {
        setResizing(false)
        const finalWidth = dragWidthRef.current
        dragWidthRef.current = null
        if (finalWidth !== null) setWidth(finalWidth)
      },
    })
  }

  const onResizeKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (event.key === 'ArrowRight' || event.key === 'ArrowLeft') {
      event.preventDefault()
      event.stopPropagation()
      setWidth(prefs.width + (event.key === 'ArrowRight' ? RESIZE_STEP : -RESIZE_STEP))
    } else if (event.key === 'Home') {
      event.preventDefault()
      setWidth(EDITOR_TREE_DEFAULT_WIDTH)
    }
  }

  return (
    <aside
      ref={columnRef}
      id={id}
      aria-label={label}
      onKeyDown={onKeyDown}
      className="relative flex max-w-[50%] shrink-0 flex-col border-r border-[color:var(--border-subtle)] bg-[color:var(--bg-surface)]"
      style={{ width: clampEditorTreeWidth(dragWidthRef.current ?? prefs.width) }}
    >
      {children}
      <div
        role="separator"
        aria-orientation="vertical"
        aria-label={resizeLabel}
        aria-valuemin={EDITOR_TREE_MIN_WIDTH}
        aria-valuemax={EDITOR_TREE_MAX_WIDTH}
        aria-valuenow={prefs.width}
        tabIndex={0}
        onPointerDown={onResizePointerDown}
        onKeyDown={onResizeKeyDown}
        onDoubleClick={() => setWidth(EDITOR_TREE_DEFAULT_WIDTH)}
        className="group absolute right-0 top-0 z-[var(--z-pane)] h-full w-1.5 translate-x-1/2 cursor-col-resize focus-visible:focus-ring"
      >
        <span
          aria-hidden="true"
          className={`absolute inset-y-0 left-1/2 w-px -translate-x-1/2 bg-[color:var(--accent-primary)] transition-opacity ${
            resizing ? 'opacity-100' : 'opacity-0 group-hover:opacity-60 group-focus-visible:opacity-100'
          }`}
        />
      </div>
    </aside>
  )
}

/** The column's switch: first in the band over the column, or in the band over the text while it is hidden. */
export function FilesColumnToggle({
  prefs,
  onPrefsChange,
  showLabel,
  hideLabel,
  columnId,
}: ColumnPrefs & { showLabel: string; hideLabel: string; columnId?: string }): JSX.Element {
  const label = prefs.visible ? hideLabel : showLabel
  return (
    <Tooltip content={label} placement="bottom">
      <IconButton
        tone={prefs.visible ? 'strong' : 'subtle'}
        onClick={() => onPrefsChange({ ...prefs, visible: !prefs.visible })}
        aria-label={label}
        aria-pressed={prefs.visible}
        aria-controls={prefs.visible ? columnId : undefined}
        className="app-no-drag shrink-0"
      >
        <svg viewBox="0 0 16 16" fill="none" className="icon-sm" aria-hidden="true">
          <rect x="2.5" y="3" width="11" height="10" rx="1.5" stroke="currentColor" strokeWidth="1.5" />
          <path d="M6 3V13" stroke="currentColor" strokeWidth="1.5" />
        </svg>
      </IconButton>
    </Tooltip>
  )
}
