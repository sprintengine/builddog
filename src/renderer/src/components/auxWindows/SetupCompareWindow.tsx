import { useEffect, useState } from 'react'

import type { AgentSyncCompare } from '../../../../../packages/studio-protocol/src/public'
import { agentSyncRuntimeName } from '../../../../shared/agent-sync-words'
import { copy } from '../../../../shared/copy'
import { useMonacoBaseTheme } from '../../hooks/useAppTheme'
import { usePairedMachineName } from '../../hooks/useMachineIdentity'
import { holdEnvironmentStudio } from '../../studio/environmentStudio'
import { detectLanguage } from '../../utils/files'
import { useCodeFontFamily } from '../../utils/fonts'
import { configureMonacoLanguages } from '../../utils/patchLanguage'
import { DiffEditor } from '../editor/MonacoEditor'
import { EmptyState, GhostButton, InlineNotice, RowButton, Spinner, Toolbar, ToolbarSpacer } from '../ui'
import { TRAFFIC_LIGHT_INSET } from '../workspace/AppTitleBar'
import { WindowCloseButton } from '../workspace/WindowControls'
import { parseSetupCompareRequest, type SetupCompareRequest } from './openSetupCompareWindow'

// The app's diff window, showing a synced agent setup on one machine beside
// the same setup on a paired machine, while sync waits for the person to keep
// one of them. It asks the machine whose sync it is (`agentSync.compare`),
// which reads both sides now and gives only the files that differ. One file
// is shown at a time, with the machine's own text on the left and the other
// machine's on the right. Nothing here writes: the answer is given from the
// toast or from Settings.

type Loaded = { ok: true; compare: AgentSyncCompare } | { ok: false; message: string }

async function loadCompare(request: SetupCompareRequest): Promise<AgentSyncCompare> {
  const held = holdEnvironmentStudio(request.target)
  try {
    const client = await held.client
    return await client.request('agentSync.compare', { item: request.item, machineName: request.machineName })
  } finally {
    held.release()
  }
}

export default function SetupCompareWindow({
  request,
  nonce = 0,
}: {
  request: string
  /** Bumps each time Compare is pressed again while this window is open, so that both sides are read again. */
  nonce?: number
}) {
  const words = copy.auxWindows.setupCompareWindow
  const theme = useMonacoBaseTheme()
  const codeFontFamily = useCodeFontFamily()
  const input = parseSetupCompareRequest(request)
  const [loaded, setLoaded] = useState<Loaded>()
  const [retry, setRetry] = useState(0)
  const [path, setPath] = useState<string | null>(null)
  // The name that the owner gave the other machine in Settings, under Machines, else its own. The machine
  // whose sync it is comes named already, as Settings showed it, and is empty for this machine.
  const machine = usePairedMachineName(input?.machineName ?? null, input?.machineName ?? '')
  const there = input?.target.name ?? ''

  useEffect(() => {
    let cancelled = false
    setLoaded(undefined)
    if (!input) {
      setLoaded({ ok: false, message: copy.auxWindows.auxWindowApp.unknownAuxiliaryWindow })
      return
    }
    void loadCompare(input).then(
      (compare) => {
        if (!cancelled) setLoaded({ ok: true, compare })
      },
      (error: unknown) => {
        if (!cancelled) setLoaded({ ok: false, message: error instanceof Error ? error.message : String(error) })
      },
    )
    return () => {
      cancelled = true
    }
  }, [request, nonce, retry]) // eslint-disable-line react-hooks/exhaustive-deps

  const files = loaded?.ok ? loaded.compare.files : []
  const shown = files.find((file) => file.path === path) ?? files[0] ?? null
  const runtime = input ? agentSyncRuntimeName(input.item.slice(input.item.indexOf(':') + 1)) : ''

  return (
    <div className="flex h-screen flex-col bg-[color:var(--sem-color-bg-app)] text-[color:var(--sem-color-text-primary)]">
      <div style={{ paddingLeft: window.api.platform === 'darwin' ? TRAFFIC_LIGHT_INSET : undefined }}>
        <Toolbar ariaLabel={words.files} edge="rule" className="app-drag-region">
          <span className="truncate">
            {!input ? '' : there ? words.titleThere(runtime, there, machine) : words.title(runtime, machine)}
          </span>
          <ToolbarSpacer />
          <WindowCloseButton onClick={() => void window.api.windowClose()} />
        </Toolbar>
      </div>
      {!loaded ? (
        <Spinner label={words.loading} />
      ) : !loaded.ok ? (
        <InlineNotice
          tone="error"
          action={
            <GhostButton size="inline" onClick={() => setRetry(retry + 1)}>
              {words.retry}
            </GhostButton>
          }
        >
          {loaded.message}
        </InlineNotice>
      ) : !shown ? (
        <EmptyState title={words.same} />
      ) : (
        <div className="flex min-h-0 flex-1">
          <nav
            aria-label={words.files}
            className="flex w-56 shrink-0 flex-col gap-0.5 overflow-y-auto border-r border-[color:var(--border-subtle)] p-2"
          >
            {files.map((file) => (
              <RowButton
                key={file.path}
                density="nav"
                selected={file.path === shown.path}
                onClick={() => setPath(file.path)}
                className="font-mono text-meta"
                title={file.path}
              >
                <span className="truncate">{file.path}</span>
              </RowButton>
            ))}
          </nav>
          <div className="min-h-0 min-w-0 flex-1">
            {shown.notText ? (
              <EmptyState title={words.notText} />
            ) : (
              <DiffEditor
                beforeMount={configureMonacoLanguages}
                theme={theme}
                language={detectLanguage(shown.path)}
                original={shown.mine ?? ''}
                modified={shown.theirs ?? ''}
                options={{
                  readOnly: true,
                  originalEditable: false,
                  automaticLayout: true,
                  renderSideBySide: true,
                  minimap: { enabled: false },
                  fontFamily: codeFontFamily,
                }}
              />
            )}
          </div>
        </div>
      )}
    </div>
  )
}
