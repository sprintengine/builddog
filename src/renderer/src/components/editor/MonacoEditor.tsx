import React, { useEffect, useSyncExternalStore } from 'react'
import {
  DiffEditor as WrapperDiffEditor,
  Editor as WrapperEditor,
  type DiffEditorProps,
  type EditorProps,
} from '@monaco-editor/react'

import { monacoLoader } from '../../utils/monacoLoader'
import { GhostButton } from '../ui/Buttons'
import { copy as appCopy } from '../../../../shared/copy'

// The app's code and diff editors. Every editor in the renderer mounts through
// these two rather than through `@monaco-editor/react` itself, because Monaco
// arrives after the first paint (utils/monacoLoader.ts). Mounted before then,
// the wrapper would ask its loader for a Monaco that nobody has configured
// yet, and that loader fetches one from a public CDN.
//
// Until Monaco is here, an editor holds its place: a box of the editor's own
// size on the editor's own ground, so nothing moves or changes colour when the
// editor is drawn into it. The theme and the options are the props the
// wrapper reads as it creates the editor, so whatever changed while it waited
// is what it is created with.

type Box = { width?: number | string; height?: number | string; wrapperProps?: object }

// The editor's ground, as index.css paints `.monaco-editor` in every theme.
const ground = <div className="h-full w-full bg-[color:var(--bg-surface)]" />

function useMonacoState() {
  const state = useSyncExternalStore(monacoLoader.subscribe, monacoLoader.state)
  useEffect(() => {
    // An editor that opens after a failed import tries again. A failure is
    // reported by the loader, and the box offers to try again.
    const now = monacoLoader.state()
    if (now === 'idle' || now === 'failed') monacoLoader.load().catch(() => undefined)
  }, [])
  return state
}

function MonacoPlaceholder({ width = '100%', height = '100%', wrapperProps, failed }: Box & { failed: boolean }) {
  const t = appCopy.editor.monacoEditor
  return (
    <section style={{ display: 'flex', position: 'relative', width, height }} {...wrapperProps}>
      {failed ? (
        <div className="flex h-full w-full items-center justify-center gap-2 bg-[color:var(--bg-surface)] text-body text-[color:var(--text-muted)]">
          {t.theEditorCouldNotLoad}
          <GhostButton onClick={() => void monacoLoader.load().catch(() => undefined)}>{t.tryAgain}</GhostButton>
        </div>
      ) : (
        ground
      )}
    </section>
  )
}

export function MonacoEditor(props: EditorProps): React.JSX.Element {
  const state = useMonacoState()
  if (state !== 'ready') return <MonacoPlaceholder {...props} failed={state === 'failed'} />
  return <WrapperEditor loading={ground} {...props} />
}

export function DiffEditor(props: DiffEditorProps): React.JSX.Element {
  const state = useMonacoState()
  if (state !== 'ready') return <MonacoPlaceholder {...props} failed={state === 'failed'} />
  return <WrapperDiffEditor loading={ground} {...props} />
}

export default MonacoEditor
