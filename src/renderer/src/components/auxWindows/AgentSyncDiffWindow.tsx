import { useEffect, useState } from 'react'
import { DiffEditor } from '../editor/MonacoEditor'

import type { AgentSyncComparison } from '../../../../../packages/studio-protocol/src/public'
import { copy } from '../../../../shared/copy'
import { useMonacoBaseTheme } from '../../hooks/useAppTheme'
import { applyAgentSync, compareAgentSync, type AgentSyncTarget } from '../../studio/agentSync'
import { useCodeFontFamily } from '../../utils/fonts'
import { configureMonacoLanguages } from '../../utils/patchLanguage'
import { GhostButton, InlineNotice, OutlineButton, PrimaryButton, Spinner, Toolbar, ToolbarSpacer } from '../ui'
import { TRAFFIC_LIGHT_INSET } from '../workspace/AppTitleBar'
import { WindowCloseButton } from '../workspace/WindowControls'

// The diff window, opened by an agent instructions update's Sync in Settings:
// this machine's file on the left, the one a paired machine has on the right,
// in the same window and editor every other diff opens in. Syncing writes the
// incoming file here. A conflict offers both sides, and either choice is a new
// version the other machines then take as a plain update.

/** What the window is opened on, read back from its params. */
function parseAgentSyncRequest(raw: string): AgentSyncTarget | null {
  try {
    const value = JSON.parse(raw) as Partial<AgentSyncTarget>
    return typeof value.item === 'string' &&
      typeof value.connectionId === 'string' &&
      typeof value.checksum === 'string'
      ? { item: value.item, connectionId: value.connectionId, checksum: value.checksum }
      : null
  } catch {
    return null
  }
}

type Reading =
  { state: 'reading' } | { state: 'ready'; comparison: AgentSyncComparison } | { state: 'failed'; message: string }

const words = copy.auxWindows.agentSyncDiffWindow

function failure(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

export default function AgentSyncDiffWindow({ request }: { request: string }) {
  const theme = useMonacoBaseTheme()
  const codeFontFamily = useCodeFontFamily()
  const target = parseAgentSyncRequest(request)
  const [reading, setReading] = useState<Reading>({ state: 'reading' })
  const [retry, setRetry] = useState(0)
  const [busy, setBusy] = useState(false)
  const [refusal, setRefusal] = useState<string | null>(null)

  useEffect(() => {
    let cancelled = false
    setReading({ state: 'reading' })
    setRefusal(null)
    const parsed = parseAgentSyncRequest(request)
    if (!parsed) {
      setReading({ state: 'failed', message: words.noRequest })
      return
    }
    void compareAgentSync(parsed)
      .then((comparison) => {
        if (!cancelled) setReading({ state: 'ready', comparison })
      })
      .catch((error: unknown) => {
        if (!cancelled) setReading({ state: 'failed', message: failure(error) })
      })
    return () => {
      cancelled = true
    }
  }, [request, retry])

  const settle = async (keep: 'incoming' | 'local'): Promise<void> => {
    if (reading.state !== 'ready' || !target || busy) return
    const { comparison } = reading
    setBusy(true)
    setRefusal(null)
    try {
      await applyAgentSync({
        item: comparison.item,
        connectionId: target.connectionId,
        checksum: comparison.incoming.version.checksum,
        keep,
        localChecksum: comparison.local?.version.checksum ?? null,
      })
      void window.api.windowClose()
    } catch (error) {
      setRefusal(failure(error))
    } finally {
      setBusy(false)
    }
  }

  const comparison = reading.state === 'ready' ? reading.comparison : null
  const title = comparison
    ? (comparison.conflict ? words.conflictTitle : words.title)(comparison.fileName, comparison.machineName)
    : ''

  return (
    <div className="flex h-screen flex-col bg-[color:var(--sem-color-bg-app)] text-[color:var(--sem-color-text-primary)]">
      <div style={{ paddingLeft: window.api.platform === 'darwin' ? TRAFFIC_LIGHT_INSET : undefined }}>
        <Toolbar ariaLabel={title || words.reading} edge="rule" className="app-drag-region">
          <span className="truncate">{title}</span>
          <ToolbarSpacer />
          {comparison ? (
            <span className="flex items-center gap-2">
              {comparison.conflict ? (
                <>
                  <OutlineButton size="xs" disabled={busy} onClick={() => void settle('local')}>
                    {words.keepThisMachines}
                  </OutlineButton>
                  <PrimaryButton size="xs" disabled={busy} onClick={() => void settle('incoming')}>
                    {words.useTheirs(comparison.machineName)}
                  </PrimaryButton>
                </>
              ) : (
                <PrimaryButton size="xs" disabled={busy} onClick={() => void settle('incoming')}>
                  {words.sync}
                </PrimaryButton>
              )}
            </span>
          ) : null}
          <WindowCloseButton onClick={() => void window.api.windowClose()} />
        </Toolbar>
      </div>
      {refusal ? (
        <InlineNotice tone="error" className="m-3">
          {refusal}
        </InlineNotice>
      ) : null}
      {reading.state === 'reading' ? (
        <Spinner label={words.reading} />
      ) : reading.state === 'failed' ? (
        <InlineNotice
          tone="error"
          className="m-3"
          action={
            <GhostButton size="inline" onClick={() => setRetry(retry + 1)}>
              {words.retry}
            </GhostButton>
          }
        >
          {reading.message}
        </InlineNotice>
      ) : (
        <div
          className="min-h-0 flex-1"
          role="region"
          aria-label={words.diffLabel(reading.comparison.fileName, reading.comparison.machineName)}
        >
          <DiffEditor
            beforeMount={configureMonacoLanguages}
            theme={theme}
            language="markdown"
            original={reading.comparison.local?.text ?? ''}
            modified={reading.comparison.incoming.text}
            options={{
              readOnly: true,
              originalEditable: false,
              automaticLayout: true,
              renderSideBySide: true,
              minimap: { enabled: false },
              fontFamily: codeFontFamily,
              wordWrap: 'on',
            }}
          />
        </div>
      )}
    </div>
  )
}
