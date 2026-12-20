import type * as Monaco from 'monaco-editor'

/**
 * What the diff viewer, its tour and its chat toolbar read of the diff on
 * screen. It is Monaco's own diff editor in the unified view and the ribbon
 * editor (RibbonDiffEditor.tsx) side by side, and both have these methods
 * with these shapes.
 */
export type DiffEditorHandle = Pick<
  Monaco.editor.IStandaloneDiffEditor,
  'getOriginalEditor' | 'getModifiedEditor' | 'getLineChanges' | 'onDidUpdateDiff' | 'updateOptions' | 'onDidDispose'
>
